import json
import sqlite3
import subprocess
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from edge.ledger import GENESIS, Ledger, canonical, hash_of, verify_event

ROOT = Path(__file__).resolve().parents[3]
NODE = "11111111-2222-3333-4444-555555555555"


@pytest.fixture()
def ledger(tmp_path):
    return Ledger(tmp_path / "l.db", NODE, Ed25519PrivateKey.generate())


def test_canonical_sorts_keys_and_rejects_floats():
    assert canonical({"b": 1, "a": {"d": None, "c": "مرحبا"}}) == '{"a":{"c":"مرحبا","d":null},"b":1}'
    with pytest.raises(ValueError):
        canonical({"x": 1.5})


def test_chain_links_and_verifies(ledger):
    a = ledger.append("node_boot", "system")
    b = ledger.append("tag_read", "uhf_rfid", device_id="HH-1", tag_ref="30340ABC", payload={"rssi": -51})
    assert a["prev_hash"] == GENESIS and b["prev_hash"] == a["hash"] and b["seq"] == 2
    assert ledger.verify() is None


def test_any_change_is_detected(ledger):
    ledger.append("tag_read", "nfc", tag_ref="04:AA")
    e = ledger.all()[0]
    forged = {**e, "tag_ref": "04:BB"}
    assert "altered" in verify_event(forged, ledger.public_key)
    reh = {**forged, "hash": hash_of(forged)}  # recomputing the hash doesn't help without the node's key
    assert "signature" in verify_event(reh, ledger.public_key)


def test_ledger_is_append_only(ledger):
    ledger.append("tag_read", "nfc", tag_ref="04:AA")
    with pytest.raises(sqlite3.IntegrityError):
        ledger.db.execute("update events set body = '{}' where seq = 1")
    with pytest.raises(sqlite3.IntegrityError):
        ledger.db.execute("delete from events")


def test_cloud_verifier_accepts_python_records(ledger, tmp_path):
    """Cross-language: the TypeScript verifier in the cloud must accept exactly what the Python edge signs."""
    ledger.append("node_boot", "system")
    ledger.append("inspection", "uhf_rfid", device_id="HH-ATEX-4417", badge_id="BDG-1003", tag_ref="30340ABCDEF",
                  payload={"tag_no": "KRN-0003", "result": "yellow", "restrictions": "لا عمل قرب الحواف", "checklist": [{"code": "TOE", "result": "fail"}]})
    f = tmp_path / "chain.json"
    f.write_text(json.dumps({"public_key": ledger.public_key, "events": ledger.all()}, ensure_ascii=False), encoding="utf-8")
    out = subprocess.run(["npx", "-y", "tsx", "scripts/verify-chain.ts", str(f)], cwd=ROOT, capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stdout + out.stderr
    assert '"verified":2' in out.stdout
