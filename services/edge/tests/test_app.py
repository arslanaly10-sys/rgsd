import importlib

from fastapi.testclient import TestClient


def client(tmp_path, monkeypatch):
    monkeypatch.setenv("EDGE_DATA", str(tmp_path))
    monkeypatch.setenv("EDGE_NODE_ID", "11111111-2222-3333-4444-555555555555")
    monkeypatch.delenv("EDGE_CLOUD_URL", raising=False)
    import edge.app as app_mod
    importlib.reload(app_mod)
    return TestClient(app_mod.app)


def test_read_inspect_and_verify_offline(tmp_path, monkeypatch):
    with client(tmp_path, monkeypatch) as c:
        assert c.get("/health").json()["head"]["seq"] == 1  # node_boot
        assert c.post("/reads", json={"reader": "uhf_rfid", "device_id": "HH-1", "value": "30340ABC", "rssi": -50}).json()["seq"] == 2
        bad = c.post("/inspections", json={"reader": "uhf_rfid", "device_id": "HH-1", "tag_ref": "30340ABC", "offline_id": "abcdefgh-1", "tag_no": "KRN-0003", "type": "periodic_7day",
                                           "checklist": [{"code": "TOE", "result": "fail"}], "result": "yellow", "inspector": "inspector@demo.rgs", "inspector_badge": "BDG-1", "competent_person_confirmed": True})
        assert bad.status_code == 422  # yellow without a restriction is refused at the scaffold
        ok = c.post("/inspections", json={"reader": "uhf_rfid", "device_id": "HH-1", "tag_ref": "30340ABC", "offline_id": "abcdefgh-2", "tag_no": "KRN-0003", "type": "periodic_7day",
                                          "checklist": [{"code": "TOE", "result": "fail"}], "result": "yellow", "restrictions": "No work near open edges", "inspector": "inspector@demo.rgs",
                                          "inspector_badge": "BDG-1", "competent_person_confirmed": True})
        assert ok.status_code == 200 and ok.json()["queued_for_cloud"] == 3
        c.post("/presence", json={"kind": "zone_entry", "gateway": "BLE-GATE-1", "badge_id": "BDG-1", "zone": "Cellar deck", "rssi": -61})
        v = c.get("/ledger/verify").json()
        assert v == {"ok": True, "fault": None, "records": 4}
