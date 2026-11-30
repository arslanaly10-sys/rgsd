"""Physical edge node → cloud, used by tests/e2e/edge.cjs: python3 tests/e2e/edge-sync.py <base_url> <data_dir> <node_id> <epc> [tamper]"""
import json
import sys
import uuid

sys.path.insert(0, "services/edge")
from pathlib import Path  # noqa: E402

from edge.ledger import Ledger, hash_of, load_or_create_key  # noqa: E402
from edge.sync import Syncer  # noqa: E402

base, data, node, epc = sys.argv[1:5]
tamper = len(sys.argv) > 5
d = Path(data)
led = Ledger(d / "ledger.db", node, load_or_create_key(d / "node_key.pem"))
s = Syncer(led, base)
if tamper:
    # A forged record: valid shape, chained to the cloud's head, but signed with the wrong key.
    import base64
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    seq, prev = led.head()
    e = {"node": node, "seq": seq + 1, "kind": "inspection", "reader": "uhf_rfid", "device_id": "HH-ROGUE", "badge_id": None, "tag_ref": epc,
         "payload": {"result": "green"}, "recorded_at": "2026-11-30T06:00:00.000Z", "prev_hash": prev}
    e["hash"] = hash_of(e)
    e["signature"] = base64.b64encode(Ed25519PrivateKey.generate().sign(e["hash"].encode())).decode()
    r = s.http.post(f"{base}/api/edge/ingest", json={"events": [e]}, headers={"x-edge-node": node})
    print(json.dumps({"status": r.status_code, **r.json()}))
    sys.exit(0)
led.append("tag_read", "uhf_rfid", device_id="HH-ATEX-7781", tag_ref=epc, payload={"rssi": -47, "antenna": 2})
led.append("zone_entry", "ble", device_id="BLE-GATE-1", badge_id="BDG-1001", payload={"zone": "Process deck", "rssi": -62})
led.append("inspection", "uhf_rfid", device_id="HH-ATEX-7781", badge_id="BDG-INSP", tag_ref=epc, payload={
    "offline_id": str(uuid.uuid4()), "type": "periodic_7day", "result": "green", "inspector": "inspector@demo.rgs", "competent_person_confirmed": True,
    "checklist": [{"code": c, "result": "pass"} for c in ["FND", "STD", "LED", "BRC", "TIE", "PLT", "GRD", "TOE", "ACC", "LDG", "CPL", "SGN"]] + [{"code": "HAR", "result": "na"}]})
first = s.push_once()
again = s.push_once()  # nothing left: idempotent
print(json.dumps({"first": first, "again": again, "backlog": led.backlog(), "verify": led.verify()}))
