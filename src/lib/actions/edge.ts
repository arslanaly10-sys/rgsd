"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { one, withUser } from "@/lib/db";
import { appendVirtual, presence, verifyNode } from "@/lib/edge";

const back = (staff: boolean, q: string): never => redirect(`${staff ? "/ops" : "/client"}/edge?${q}`);
const MUSTER_ROLES = ["admin", "ops_manager", "hse_training", "site_supervisor"];

/** Anyone who can see the node, client included, can re-verify its whole ledger. */
export async function verifyLedgerAction(fd: FormData) {
  const s = await requireSession();
  const id = String(fd.get("node"));
  const seen = await withUser(s, (db) => one<{ id: string }>(db, "select id from edge_nodes where id = $1", [id]));
  if (!seen) back(s.isStaff, "msg=err:Edge node not found.");
  const r = await verifyNode(id);
  back(s.isStaff, `node=${id}&msg=${encodeURIComponent(r.fault ? `err:${r.node}: ${r.fault}. ${r.verified} of ${r.records} records verified before the break.` : `ok:${r.node}: all ${r.records} records verified. Every hash, signature and link checks out; head ${r.head.slice(0, 16)}…`)}`);
}

/** Muster drill / emergency: the edge snapshots who is inside the zone; BLE readers at the muster point check people in. */
export async function musterAction(fd: FormData) {
  const s = await requireSession("staff");
  assertCanAct(s);
  if (!MUSTER_ROLES.includes(s.role)) back(true, "msg=err:Only HSE, supervisors and managers can start or clear a muster.");
  const node = String(fd.get("node")), step = String(fd.get("step"));
  const n = await withUser(s, (db) => one<{ id: string; site_id: string }>(db, "select id, site_id from edge_nodes where id = $1", [node]));
  if (!n) back(true, "msg=err:Edge node not found.");
  let msg = "";
  if (step === "start") {
    await appendVirtual(node, { kind: "muster_start", reader: "system", device_id: "edge", badge_id: null, tag_ref: null, payload: { by: s.id, by_name: s.fullName, reason: String(fd.get("reason") || "Drill") } });
    msg = "ok:Muster started. Everyone the zone gates saw inside is now on the roll.";
  } else if (step === "reads") {
    // Demo: the muster-point BLE gateway hears every badge except the last one inside the zone.
    const m = await withUser(s, (db) => presence(db, n!.site_id));
    const hear = m.unaccounted.slice(0, Math.max(0, m.unaccounted.length - 1));
    for (const p of hear) await appendVirtual(node, { kind: "muster_checkin", reader: "ble", device_id: "BLE-MUSTER-A", badge_id: p.badge_id, tag_ref: null, payload: { point: "Muster point A", rssi: -58 } });
    msg = `ok:${hear.length} badge(s) heard at muster point A.`;
  } else if (step === "checkin") {
    const badge = String(fd.get("badge"));
    await appendVirtual(node, { kind: "muster_checkin", reader: "manual", device_id: "edge", badge_id: badge, tag_ref: null, payload: { point: "Muster point A", confirmed_by: s.fullName, note: "Confirmed by head count" } });
    msg = `ok:${badge} accounted for by head count.`;
  } else {
    await appendVirtual(node, { kind: "muster_clear", reader: "system", device_id: "edge", badge_id: null, tag_ref: null, payload: { by: s.id, by_name: s.fullName } });
    msg = "ok:Muster cleared. Work may resume when the permit holder re-validates permits.";
  }
  revalidatePath("/ops/edge");
  back(true, `node=${node}&msg=${encodeURIComponent(msg)}`);
}
