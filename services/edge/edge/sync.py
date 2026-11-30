"""Store-and-forward sync to the cloud. The site may be offline for days (offshore VSAT, weather): nothing is lost,
records leave in order, and the cloud re-verifies every signature and link before accepting them."""
from __future__ import annotations

import logging
import time

import httpx

from .ledger import Ledger

log = logging.getLogger("edge.sync")


class Syncer:
    def __init__(self, ledger: Ledger, cloud_url: str, *, batch: int = 200, client: httpx.Client | None = None) -> None:
        self.ledger, self.url, self.batch = ledger, cloud_url.rstrip("/"), batch
        self.http = client or httpx.Client(timeout=30)
        self.last_error: str | None = None
        self.last_ok: float | None = None

    def push_once(self) -> dict:
        """Send the oldest unsynced records. Returns the cloud's answer, or raises on a network error."""
        events = self.ledger.pending(self.batch)
        if not events:
            return {"accepted": 0, "duplicates": 0}
        r = self.http.post(f"{self.url}/api/edge/ingest", json={"events": events}, headers={"x-edge-node": self.ledger.node_id})
        body = r.json()
        if r.status_code == 409:
            # The cloud's chain disagrees with ours: stop and alert. Never rewrite history to "fix" it.
            self.last_error = body.get("error", "chain conflict")
            log.error("cloud refused batch: %s (cloud expects #%s)", self.last_error, body.get("expected_seq"))
            return body
        r.raise_for_status()
        outcomes = {o["seq"]: o["outcome"] for o in body.get("outcomes", [])}
        self.ledger.mark_synced(outcomes, events[-1]["seq"])
        self.last_error, self.last_ok = None, time.time()
        return body

    def drain(self) -> int:
        sent = 0
        while self.ledger.backlog():
            r = self.push_once()
            if "error" in r:
                break
            sent += r.get("accepted", 0) + r.get("duplicates", 0)
            if not r.get("accepted") and not r.get("duplicates"):
                break
        return sent

    def run_forever(self, interval: float = 15.0) -> None:
        backoff = interval
        while True:
            try:
                self.drain()
                backoff = interval
            except httpx.HTTPError as e:  # link down: keep everything, retry with backoff up to 10 minutes
                self.last_error = f"link down: {e.__class__.__name__}"
                backoff = min(backoff * 2, 600)
            time.sleep(backoff)
