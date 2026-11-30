import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { one, withUser } from "@/lib/db";
import { appendVirtual, EdgeError, inspectVirtual } from "@/lib/edge";
import { READERS } from "@/lib/edge-core";
import { InspectionError, InspectionIn } from "@/lib/inspections";

/* Handheld → site edge (virtual node in the cloud). Camera-free: tag reads come from UHF RFID, NFC, BLE or a laser scanner. */
export const maxDuration = 60;
const In = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tag_read"), node: z.string().uuid(), reader: z.enum(READERS), device_id: z.string().max(80), value: z.string().min(2).max(120) }),
  z.object({ kind: z.literal("inspection"), node: z.string().uuid(), reader: z.enum(READERS), device_id: z.string().max(80), value: z.string().min(2).max(120), inspection: InspectionIn }),
]);

export async function POST(req: Request) {
  const s = await getSession();
  if (!s || !s.isStaff) return NextResponse.json({ error: "Sign in as RGS staff." }, { status: 401 });
  const b = In.safeParse(await req.json().catch(() => null));
  if (!b.success) return NextResponse.json({ error: "Incomplete record.", issues: b.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  const d = b.data;
  // The person must be able to see the node's site (RLS), so nobody writes to another org's ledger.
  const visible = await withUser(s, (db) => one<{ id: string }>(db, "select id from edge_nodes where id = $1 and status = 'active'", [d.node]));
  if (!visible) return NextResponse.json({ error: "Edge node not found." }, { status: 404 });
  try {
    if (d.kind === "tag_read") {
      const { event, scaffold } = await appendVirtual(d.node, { kind: "tag_read", reader: d.reader, device_id: d.device_id, badge_id: null, tag_ref: d.value.trim(), payload: { by: s.id } });
      if (!scaffold) return NextResponse.json({ error: `Tag ${d.value} is not registered on this site. The read is logged (#${event.seq}).`, seq: event.seq }, { status: 404 });
      const sc = await withUser(s, (db) => one(db,
        `select sc.tag_no, sc.status, sc.type, sc.location_desc, sc.restrictions, sc.load_class, sc.next_inspection_due, sc.last_inspected_at, sc.rfid_epc, sc.nfc_uid,
           (select count(*)::int from defects df where df.scaffold_id = sc.id and df.status = 'open') open_defects
         from scaffolds sc where sc.id = $1`, [scaffold.id]));
      return NextResponse.json({ seq: event.seq, hash: event.hash, scaffold: sc });
    }
    const r = await inspectVirtual(s, d.node, d.reader, d.device_id, d.value.trim(), d.inspection);
    return NextResponse.json(r);
  } catch (e) {
    if (e instanceof InspectionError || e instanceof EdgeError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[edge event]", e);
    return NextResponse.json({ error: "The edge could not store this record." }, { status: 500 });
  }
}
