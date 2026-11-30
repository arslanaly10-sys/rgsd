"""FastAPI service on the site edge node. Handhelds, fixed UHF portals and BLE gateways talk to it over the site LAN;
it never needs the internet to accept a record."""
from __future__ import annotations

import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from .ledger import Ledger, load_or_create_key
from .sync import Syncer

DATA = Path(os.environ.get("EDGE_DATA", "./data"))
DATA.mkdir(parents=True, exist_ok=True)
NODE_ID = os.environ.get("EDGE_NODE_ID", "00000000-0000-0000-0000-000000000000")
CLOUD = os.environ.get("EDGE_CLOUD_URL", "")

ledger = Ledger(DATA / "ledger.db", NODE_ID, load_or_create_key(DATA / "node_key.pem"))
syncer = Syncer(ledger, CLOUD) if CLOUD else None

Reader = Literal["uhf_rfid", "nfc", "ble", "laser_barcode", "manual"]


class TagRead(BaseModel):
    reader: Reader
    device_id: str = Field(max_length=80)
    value: str = Field(min_length=2, max_length=120, description="EPC, NFC UID, or barcode/tag number")
    rssi: int | None = None
    antenna: int | None = None


class ChecklistItem(BaseModel):
    code: str = Field(max_length=8)
    result: Literal["pass", "fail", "na"]


class Inspection(BaseModel):
    reader: Reader
    device_id: str = Field(max_length=80)
    tag_ref: str = Field(min_length=2, max_length=120)
    offline_id: str = Field(min_length=8, max_length=64)
    tag_no: str = Field(pattern=r"^[A-Z]{3}-\d{4}$")
    type: Literal["handover", "periodic_7day", "after_weather", "after_modification", "ad_hoc"]
    checklist: list[ChecklistItem] = Field(min_length=1, max_length=40)
    result: Literal["green", "yellow", "red"]
    restrictions: str | None = Field(default=None, max_length=400)
    override_reason: str | None = Field(default=None, max_length=500)
    inspector: str = Field(description="Inspector's OneSite email or id, confirmed by their badge tap")
    inspector_badge: str
    competent_person_confirmed: bool


class Presence(BaseModel):
    kind: Literal["zone_entry", "zone_exit", "muster_checkin"]
    gateway: str = Field(max_length=80)
    badge_id: str = Field(max_length=80)
    zone: str | None = None
    rssi: int | None = None


class Muster(BaseModel):
    action: Literal["start", "clear"]
    by: str
    reason: str = "Drill"


@asynccontextmanager
async def lifespan(_: FastAPI):
    if ledger.head()[0] == 0:
        ledger.append("node_boot", "system", device_id="edge", payload={"firmware": "edge 1.4.2"})
    if syncer:
        threading.Thread(target=syncer.run_forever, daemon=True).start()
    yield


app = FastAPI(title="RGS OneSite edge node", version="1.4.2", lifespan=lifespan)


@app.get("/health")
def health() -> dict:
    seq, h = ledger.head()
    return {"node": NODE_ID, "public_key": ledger.public_key, "head": {"seq": seq, "hash": h}, "backlog": ledger.backlog(),
            "cloud": CLOUD or None, "last_sync_error": syncer.last_error if syncer else None}


@app.post("/reads")
def read(r: TagRead) -> dict:
    e = ledger.append("tag_read", r.reader, device_id=r.device_id, tag_ref=r.value.strip(), payload={k: v for k, v in {"rssi": r.rssi, "antenna": r.antenna}.items() if v is not None})
    return {"seq": e["seq"], "hash": e["hash"]}


@app.post("/inspections")
def inspect(i: Inspection) -> dict:
    # The same hard rules as the cloud, so the inspector hears about a problem while still at the scaffold.
    if not i.competent_person_confirmed:
        raise HTTPException(422, "Confirm you inspected the scaffold in person before signing.")
    if i.result == "yellow" and not (i.restrictions or "").strip():
        raise HTTPException(422, "A yellow tag needs the restriction written on it.")
    payload = i.model_dump(exclude={"reader", "device_id", "tag_ref"})
    payload["checklist"] = [c.model_dump() for c in i.checklist]
    e = ledger.append("inspection", i.reader, device_id=i.device_id, badge_id=i.inspector_badge, tag_ref=i.tag_ref, payload=payload)
    return {"seq": e["seq"], "hash": e["hash"], "queued_for_cloud": ledger.backlog()}


@app.post("/presence")
def presence(p: Presence) -> dict:
    e = ledger.append(p.kind, "ble", device_id=p.gateway, badge_id=p.badge_id, payload={k: v for k, v in {"zone": p.zone, "rssi": p.rssi}.items() if v is not None})
    return {"seq": e["seq"]}


@app.post("/muster")
def muster(m: Muster) -> dict:
    e = ledger.append("muster_start" if m.action == "start" else "muster_clear", "system", device_id="edge", payload={"by": m.by, "reason": m.reason})
    return {"seq": e["seq"]}


@app.get("/ledger/verify")
def verify() -> dict:
    fault = ledger.verify()
    return {"ok": fault is None, "fault": fault, "records": ledger.head()[0]}


@app.post("/sync")
def sync_now() -> dict:
    if not syncer:
        raise HTTPException(400, "No cloud configured (EDGE_CLOUD_URL).")
    return {"sent": syncer.drain(), "backlog": ledger.backlog(), "error": syncer.last_error}
