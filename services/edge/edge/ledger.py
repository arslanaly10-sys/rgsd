"""Append-only, signed, hash-chained ledger kept on the edge node (SQLite, WAL).

Must stay byte-for-byte compatible with src/lib/edge-core.ts in the cloud:
  canonical = JSON, keys sorted at every level, no whitespace, UTF-8, integers only
  hash      = hex(sha256(canonical(body)))
  signature = base64(ed25519_sign(private_key, hash as UTF-8))
"""
from __future__ import annotations

import base64
import hashlib
import json
import sqlite3
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

KINDS = {"tag_read", "inspection", "zone_entry", "zone_exit", "muster_start", "muster_checkin", "muster_clear", "node_boot"}
READERS = {"uhf_rfid", "nfc", "ble", "laser_barcode", "manual", "system"}
GENESIS = "GENESIS"
BODY_KEYS = ("node", "seq", "kind", "reader", "device_id", "badge_id", "tag_ref", "payload", "recorded_at", "prev_hash")


def _check(v: Any) -> None:
    if isinstance(v, bool) or v is None or isinstance(v, (int, str)):
        return
    if isinstance(v, float):
        raise ValueError("Ledger payloads carry integers only (scale decimals, e.g. millimetres).")
    if isinstance(v, list):
        for x in v:
            _check(x)
        return
    if isinstance(v, dict):
        for x in v.values():
            _check(x)
        return
    raise TypeError(f"Unsupported value in ledger payload: {type(v).__name__}")


def canonical(v: Any) -> str:
    _check(v)
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def now_iso() -> str:
    """UTC with millisecond precision and a Z suffix, exactly what the cloud stores and re-verifies."""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def body_of(e: dict) -> dict:
    return {k: e.get(k) if k != "payload" else (e.get("payload") or {}) for k in BODY_KEYS}


def hash_of(e: dict) -> str:
    return hashlib.sha256(canonical(body_of(e)).encode("utf-8")).hexdigest()


def public_key_b64(key: Ed25519PrivateKey) -> str:
    raw = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return base64.b64encode(raw).decode()


def verify_event(e: dict, public_b64: str, prev: str | None = None, seq: int | None = None) -> str | None:
    """Returns None when the record is intact, else the reason."""
    if seq is not None and e["seq"] != seq:
        return f"sequence gap: expected #{seq}, got #{e['seq']}"
    if prev is not None and e["prev_hash"] != prev:
        return f"chain broken at #{e['seq']}"
    if hash_of(e) != e["hash"]:
        return f"record #{e['seq']} was altered"
    try:
        Ed25519PublicKey.from_public_bytes(base64.b64decode(public_b64)).verify(base64.b64decode(e["signature"]), e["hash"].encode())
    except Exception:  # noqa: BLE001 - any failure is an invalid signature
        return f"record #{e['seq']} has an invalid signature"
    return None


def load_or_create_key(path: Path) -> Ed25519PrivateKey:
    """On real hardware the key is generated inside the TPM and never leaves it; a file is the development stand-in."""
    if path.exists():
        k = serialization.load_pem_private_key(path.read_bytes(), password=None)
        assert isinstance(k, Ed25519PrivateKey)
        return k
    k = Ed25519PrivateKey.generate()
    path.write_bytes(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    path.chmod(0o600)
    return k


@dataclass
class Ledger:
    path: Path
    node_id: str
    key: Ed25519PrivateKey

    def __post_init__(self) -> None:
        self._lock = threading.Lock()
        self.db = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self.db.execute("pragma journal_mode=wal")
        self.db.execute("pragma synchronous=full")  # a record acknowledged to the handheld survives power loss
        self.db.execute(
            """create table if not exists events (seq integer primary key, body text not null, hash text not null unique,
               signature text not null, synced_at text, outcome text)""")
        self.db.execute(
            """create trigger if not exists events_no_update before update of body, hash, signature on events
               begin select raise(abort, 'ledger is append-only'); end""")
        self.db.execute("create trigger if not exists events_no_delete before delete on events begin select raise(abort, 'ledger is append-only'); end")

    @property
    def public_key(self) -> str:
        return public_key_b64(self.key)

    def head(self) -> tuple[int, str]:
        row = self.db.execute("select seq, hash from events order by seq desc limit 1").fetchone()
        return (row[0], row[1]) if row else (0, GENESIS)

    def append(self, kind: str, reader: str, *, device_id: str | None = None, badge_id: str | None = None, tag_ref: str | None = None,
               payload: dict | None = None, recorded_at: str | None = None) -> dict:
        if kind not in KINDS:
            raise ValueError(f"unknown kind {kind}")
        if reader not in READERS:
            raise ValueError(f"unknown reader {reader}")
        with self._lock:
            seq, prev = self.head()
            e = {"node": self.node_id, "seq": seq + 1, "kind": kind, "reader": reader, "device_id": device_id, "badge_id": badge_id,
                 "tag_ref": tag_ref, "payload": payload or {}, "recorded_at": recorded_at or now_iso(), "prev_hash": prev}
            e["hash"] = hash_of(e)
            e["signature"] = base64.b64encode(self.key.sign(e["hash"].encode())).decode()
            self.db.execute("insert into events (seq, body, hash, signature) values (?,?,?,?)", (e["seq"], canonical(body_of(e)), e["hash"], e["signature"]))
            return e

    def _row(self, r: tuple) -> dict:
        e = json.loads(r[1])
        e.update(hash=r[2], signature=r[3])
        return e

    def pending(self, limit: int = 200) -> list[dict]:
        return [self._row(r) for r in self.db.execute("select seq, body, hash, signature from events where synced_at is null order by seq limit ?", (limit,))]

    def all(self) -> list[dict]:
        return [self._row(r) for r in self.db.execute("select seq, body, hash, signature from events order by seq")]

    def mark_synced(self, outcomes: dict[int, str], upto: int) -> None:
        with self._lock:
            self.db.execute("update events set synced_at = ? where seq <= ? and synced_at is null", (now_iso(), upto))
            for seq, outcome in outcomes.items():
                self.db.execute("update events set outcome = ? where seq = ?", (outcome, seq))

    def backlog(self) -> int:
        return self.db.execute("select count(*) from events where synced_at is null").fetchone()[0]

    def verify(self) -> str | None:
        prev, seq = GENESIS, 0
        for e in self.all():
            fault = verify_event(e, self.public_key, prev, seq + 1)
            if fault:
                return fault
            prev, seq = e["hash"], e["seq"]
        return None
