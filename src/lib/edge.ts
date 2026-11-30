import "server-only";
import { z } from "zod";
import { getSessionById, type Session } from "./auth";
import { one, rows, withSystem, type Db } from "./db";
import { InspectionError, InspectionIn, recordInspection } from "./inspections";
import { EVENT_KINDS, READERS, signEvent, verifyChain, verifyEvent, type EventBody, type SignedEvent } from "./edge-core";

/*
 * Cloud side of the restricted-area field flow.
 *
 * Physical edge nodes (services/edge, Python) sign and chain records on site and push batches to /api/edge/ingest.
 * Virtual edge nodes run the same ledger here in the cloud for sites without on-site hardware yet (and for the demo):
 * the handheld posts to /api/edge/event and the record is signed with the node's key held server-side.
 */

export type EdgeNode = { id: string; org_id: string; client_company_id: string; site_id: string; name: string; public_key: string; mode: string; status: string; last_seq: string; last_hash: string };

export class EdgeError extends Error { constructor(message: string, public status = 400, public extra: Record<string, unknown> = {}) { super(message); } }

export const SignedEventIn = z.object({
  node: z.string().uuid(), seq: z.number().int().positive(), kind: z.enum(EVENT_KINDS), reader: z.enum(READERS),
  device_id: z.string().max(80).nullable(), badge_id: z.string().max(80).nullable(), tag_ref: z.string().max(120).nullable(),
  payload: z.record(z.string(), z.unknown()), recorded_at: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, "UTC, millisecond precision, e.g. 2026-11-30T07:15:02.120Z"), prev_hash: z.string().max(80),
  hash: z.string().regex(/^[0-9a-f]{64}$/), signature: z.string().max(200),
});

const nodeFor = (db: Db, id: string, lock = false) => one<EdgeNode>(db, `select * from edge_nodes where id = $1 ${lock ? "for update" : ""}`, [id]);

/** Resolve a tag read (EPC, NFC UID, printed tag no or QR payload) to a scaffold on the node's site. */
async function resolveTag(db: Db, siteId: string, ref: string | null) {
  if (!ref) return null;
  const v = ref.trim();
  return one<{ id: string; tag_no: string; status: string; client_company_id: string }>(db,
    `select id, tag_no, status, client_company_id from scaffolds where site_id = $2 and (upper(rfid_epc) = upper($1) or upper(replace(nfc_uid, ':', '')) = upper(replace($1, ':', '')) or tag_no = upper($1) or qr_code = $1) limit 1`, [v, siteId]);
}

async function insertEvent(db: Db, n: EdgeNode, e: SignedEvent, derived: { scaffold_id?: string | null; inspection_id?: string | null; outcome?: string | null }) {
  await db.query(
    `insert into field_events (org_id, client_company_id, site_id, edge_node_id, seq, kind, reader, device_id, badge_id, tag_ref, scaffold_id, inspection_id, payload, recorded_at, prev_hash, hash, signature, outcome)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [n.org_id, n.client_company_id, n.site_id, n.id, e.seq, e.kind, e.reader, e.device_id, e.badge_id, e.tag_ref, derived.scaffold_id ?? null, derived.inspection_id ?? null,
      JSON.stringify(e.payload), e.recorded_at, e.prev_hash, e.hash, e.signature, derived.outcome ?? "ok"]);
  await db.query("update edge_nodes set last_seq = $2, last_hash = $3, last_seen_at = now(), last_sync_at = now() where id = $1", [n.id, e.seq, e.hash]);
}

/** Virtual node: sign and append one record now. */
export async function appendVirtual(nodeId: string, ev: Omit<EventBody, "node" | "seq" | "prev_hash" | "recorded_at"> & { recorded_at?: string }, derived: { scaffold_id?: string | null; inspection_id?: string | null } = {}) {
  return withSystem(async (db) => {
    const n = await nodeFor(db, nodeId, true);
    if (!n || n.status !== "active") throw new EdgeError("This edge node is not active.", 404);
    const key = await one<{ private_key: string }>(db, "select private_key from edge_node_keys where edge_node_id = $1", [nodeId]);
    if (!key) throw new EdgeError("This is a physical edge node: records come from the device, not the cloud.", 409);
    const sc = derived.scaffold_id === undefined ? await resolveTag(db, n.site_id, ev.tag_ref) : null;
    const e = signEvent({ ...ev, node: n.id, seq: Number(n.last_seq) + 1, prev_hash: n.last_hash, recorded_at: ev.recorded_at ?? new Date().toISOString() }, key.private_key);
    await insertEvent(db, n, e, { scaffold_id: derived.scaffold_id ?? sc?.id ?? null, inspection_id: derived.inspection_id ?? null, outcome: ev.kind === "tag_read" && !sc && derived.scaffold_id === undefined ? "unknown tag" : "ok" });
    return { event: e, scaffold: sc };
  });
}

/** Physical node: verify signature and chain continuity for a batch, append, then process each record. */
export async function ingestBatch(nodeId: string, events: SignedEvent[]) {
  const accepted: { seq: number; outcome: string }[] = [];
  let duplicates = 0;
  await withSystem(async (db) => {
    const n = await nodeFor(db, nodeId, true);
    if (!n) throw new EdgeError("Unknown edge node.", 404);
    if (n.status !== "active") throw new EdgeError("This edge node has been revoked. Its records are refused.", 403);
    let seq = Number(n.last_seq), prev = n.last_hash;
    for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
      if (e.node !== n.id) throw new EdgeError(`Record #${e.seq} names another node.`, 400);
      if (e.seq <= seq) {
        const have = await one<{ hash: string }>(db, "select hash from field_events where edge_node_id = $1 and seq = $2", [n.id, e.seq]);
        if (have?.hash === e.hash) { duplicates++; continue; }
        throw new EdgeError(`Record #${e.seq} conflicts with the one already stored: possible tampering or a cloned node.`, 409, { expected_seq: seq + 1, head_hash: prev });
      }
      const v = verifyEvent(e, n.public_key, prev, seq + 1);
      if (!v.ok) throw new EdgeError(`Batch refused: ${v.reason}.`, 409, { expected_seq: seq + 1, head_hash: prev });
      const derived = await process(db, n, e);
      await insertEvent(db, n, e, derived);
      accepted.push({ seq: e.seq, outcome: derived.outcome ?? "ok" });
      seq = e.seq; prev = e.hash;
    }
    await db.query("update edge_nodes set last_seen_at = now(), last_sync_at = now() where id = $1", [n.id]);
  });
  return { accepted: accepted.length, duplicates, outcomes: accepted };
}

/** What a record means for the rest of OneSite: link scaffolds, and turn signed inspections into real inspections. */
async function process(db: Db, n: EdgeNode, e: SignedEvent): Promise<{ scaffold_id?: string | null; inspection_id?: string | null; outcome?: string }> {
  const sc = await resolveTag(db, n.site_id, e.tag_ref);
  if (e.kind === "tag_read") return { scaffold_id: sc?.id ?? null, outcome: sc ? "ok" : "unknown tag" };
  if (e.kind !== "inspection") return { scaffold_id: sc?.id ?? null };
  const p = e.payload as Record<string, unknown>;
  const who = await one<{ id: string }>(db, "select id from profiles where org_id = $1 and (id::text = $2 or lower(email) = lower($2)) and status = 'active'", [n.org_id, String(p.inspector ?? "")]);
  const s = who ? await getSessionById(who.id) : null;
  if (!s) return { scaffold_id: sc?.id ?? null, outcome: "rejected: inspector not recognised" };
  const input = InspectionIn.safeParse({ ...p, tag_no: sc?.tag_no ?? p.tag_no, photos: [], inspected_at: e.recorded_at });
  if (!input.success) return { scaffold_id: sc?.id ?? null, outcome: `rejected: ${input.error.issues[0]?.path.join(".")} ${input.error.issues[0]?.message}` };
  try {
    const r = await recordInspection(s, input.data);
    return { scaffold_id: sc?.id ?? null, inspection_id: r.inspectionId, outcome: "ok" };
  } catch (err) {
    return { scaffold_id: sc?.id ?? null, outcome: `rejected: ${err instanceof InspectionError ? err.message : "server error"}` };
  }
}

/** Camera-free inspection from the handheld: validate and record it, then append the signed ledger record. */
export async function inspectVirtual(s: Session, nodeId: string, reader: (typeof READERS)[number], deviceId: string, tagRef: string, input: InspectionIn) {
  const r = await recordInspection(s, { ...input, photos: [] });
  const payload = { offline_id: input.offline_id, tag_no: input.tag_no, type: input.type, result: input.result, restrictions: input.restrictions ?? null, inspector: s.id, inspector_name: s.fullName,
    checklist: input.checklist.map((c) => ({ code: c.code, result: c.result })), competent_person_confirmed: input.competent_person_confirmed, override_reason: input.override_reason ?? null };
  const sc = await withSystem((db) => one<{ id: string }>(db, "select id from scaffolds where tag_no = $1", [input.tag_no]));
  const { event } = await appendVirtual(nodeId, { kind: "inspection", reader, device_id: deviceId, badge_id: null, tag_ref: tagRef, payload }, { scaffold_id: sc?.id ?? null, inspection_id: r.inspectionId });
  return { ...r, seq: event.seq, hash: event.hash };
}

// ── Reads ──

export type LedgerRow = { id: string; seq: string; kind: string; reader: string; device_id: string | null; badge_id: string | null; tag_ref: string | null; tag_no: string | null; worker: string | null; payload: Record<string, unknown>; recorded_at: string; received_at: string; hash: string; prev_hash: string; signature: string; outcome: string | null; node: string; node_name: string };

export function ledger(db: Db, opts: { siteId?: string; limit?: number } = {}) {
  return rows<LedgerRow>(db,
    `select fe.id, fe.seq, fe.kind, fe.reader, fe.device_id, fe.badge_id, fe.tag_ref, sc.tag_no, w.full_name worker, fe.payload, fe.recorded_at, fe.received_at, fe.hash, fe.prev_hash, fe.signature, fe.outcome, fe.edge_node_id node, en.name node_name
     from field_events fe join edge_nodes en on en.id = fe.edge_node_id left join scaffolds sc on sc.id = fe.scaffold_id left join workers w on w.badge_uid = fe.badge_id
     where ($1::uuid is null or fe.site_id = $1) order by fe.recorded_at desc, fe.seq desc limit $2`, [opts.siteId ?? null, opts.limit ?? 60]);
}

export type NodeRow = { id: string; name: string; hardware: string | null; mode: string; status: string; last_seq: string; last_hash: string; last_sync_at: string | null; site_id: string; site_code: string; site_name: string; zone: string; camera_allowed: boolean; client_company_id: string; events_24h: number; reads_24h: number; inspections_24h: number; rejected: number };

export function nodes(db: Db) {
  return rows<NodeRow>(db,
    `select en.id, en.name, en.hardware, en.mode, en.status, en.last_seq, en.last_hash, en.last_sync_at, en.site_id, si.code site_code, si.name site_name, si.zone, si.camera_allowed, en.client_company_id,
       (select count(*)::int from field_events fe where fe.edge_node_id = en.id and fe.recorded_at > now() - interval '24 hours') events_24h,
       (select count(*)::int from field_events fe where fe.edge_node_id = en.id and fe.kind = 'tag_read' and fe.recorded_at > now() - interval '24 hours') reads_24h,
       (select count(*)::int from field_events fe where fe.edge_node_id = en.id and fe.kind = 'inspection' and fe.recorded_at > now() - interval '24 hours') inspections_24h,
       (select count(*)::int from field_events fe where fe.edge_node_id = en.id and fe.outcome like 'rejected%') rejected
     from edge_nodes en join sites si on si.id = en.site_id order by si.code`);
}

export type Presence = { badge_id: string; worker: string | null; trade: string | null; since: string; zone: string | null };
export type Muster = { active: boolean; started_at: string | null; on_site: Presence[]; checked_in: string[]; unaccounted: Presence[] };

/** Who is inside the restricted zone right now (BLE gateways at the zone gates), and the state of any muster. */
export async function presence(db: Db, siteId: string): Promise<Muster> {
  const last = await rows<{ badge_id: string; kind: string; recorded_at: string; zone: string | null; worker: string | null; trade: string | null }>(db,
    `select distinct on (fe.badge_id) fe.badge_id, fe.kind, fe.recorded_at, fe.payload->>'zone' zone, w.full_name worker, w.trade
     from field_events fe left join workers w on w.badge_uid = fe.badge_id
     where fe.site_id = $1 and fe.kind in ('zone_entry','zone_exit') and fe.recorded_at > now() - interval '18 hours'
     order by fe.badge_id, fe.recorded_at desc, fe.seq desc`, [siteId]);
  const onSite = last.filter((x) => x.kind === "zone_entry").map((x) => ({ badge_id: x.badge_id, worker: x.worker, trade: x.trade, since: x.recorded_at, zone: x.zone }));
  const m = await one<{ kind: string; recorded_at: string; seq: string }>(db,
    "select kind, recorded_at, seq from field_events where site_id = $1 and kind in ('muster_start','muster_clear') order by recorded_at desc, seq desc limit 1", [siteId]);
  if (!m || m.kind !== "muster_start") return { active: false, started_at: null, on_site: onSite, checked_in: [], unaccounted: [] };
  const checked = (await rows<{ badge_id: string }>(db, "select distinct badge_id from field_events where site_id = $1 and kind = 'muster_checkin' and recorded_at >= $2", [siteId, m.recorded_at])).map((x) => x.badge_id);
  return { active: true, started_at: m.recorded_at, on_site: onSite, checked_in: checked, unaccounted: onSite.filter((p) => !checked.includes(p.badge_id)) };
}

/** Re-verify a node's whole ledger from genesis: every hash, every signature, every link. */
export async function verifyNode(nodeId: string) {
  return withSystem(async (db) => {
    const n = await nodeFor(db, nodeId);
    if (!n) throw new EdgeError("Unknown edge node.", 404);
    const evs = await rows<{ seq: string; kind: SignedEvent["kind"]; reader: SignedEvent["reader"]; device_id: string | null; badge_id: string | null; tag_ref: string | null; payload: Record<string, unknown>; recorded_at: Date; prev_hash: string; hash: string; signature: string; recorded_raw: string }>(db,
      `select seq, kind, reader, device_id, badge_id, tag_ref, payload, recorded_at, to_char(recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') recorded_raw, prev_hash, hash, signature
       from field_events where edge_node_id = $1 order by seq`, [nodeId]);
    const chain: SignedEvent[] = evs.map((e) => ({ node: n.id, seq: Number(e.seq), kind: e.kind, reader: e.reader, device_id: e.device_id, badge_id: e.badge_id, tag_ref: e.tag_ref, payload: e.payload, recorded_at: e.recorded_raw, prev_hash: e.prev_hash, hash: e.hash, signature: e.signature }));
    const r = verifyChain(chain, n.public_key);
    const headOk = !r.fault && chain.length === Number(n.last_seq) && (chain.at(-1)?.hash ?? "GENESIS") === n.last_hash;
    return { node: n.name, records: chain.length, verified: r.verified, fault: r.fault ?? (headOk ? null : "the stored head does not match the last record"), head: n.last_hash, checked_at: new Date().toISOString() };
  });
}

export async function restrictedSites(db: Db) {
  return rows<{ id: string; code: string; name: string; name_ar: string | null; zone: string; camera_allowed: boolean; access_requirements: string | null; node_id: string | null; node_name: string | null; client_company_id: string }>(db,
    `select si.id, si.code, si.name, si.name_ar, si.zone, si.camera_allowed, si.access_requirements, si.client_company_id,
       (select en.id from edge_nodes en where en.site_id = si.id and en.status = 'active' order by en.created_at limit 1) node_id,
       (select en.name from edge_nodes en where en.site_id = si.id and en.status = 'active' order by en.created_at limit 1) node_name
     from sites si where si.zone <> 'open' order by si.code`);
}

export { resolveTag };
