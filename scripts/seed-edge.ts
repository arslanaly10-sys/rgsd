/* SAMPLE restricted-site data: RFID/NFC tag registry, worker badges, edge nodes and a signed, hash-chained field ledger. */
import { createHash } from "node:crypto";
import type { Client } from "pg";
import { newKeyPair, signEvent, type EventBody } from "../src/lib/edge-core";

const hex = (s: string, n: number) => createHash("sha256").update(s).digest("hex").slice(0, n).toUpperCase();
// SGTIN-96-style EPC (header 30) and a 7-byte NTAG-style NFC UID (manufacturer 04), deterministic per tag.
export const epcFor = (tag: string) => `30340${hex(`epc:${tag}`, 19)}`;
export const nfcFor = (tag: string) => `04:${hex(`nfc:${tag}`, 12).match(/../g)!.join(":")}`;

const NODES: Record<string, { name: string; hardware: string; mode: "virtual" | "physical"; zones: string[]; crew: number }> = {
  KRN: { name: "KRN-EDGE-01", hardware: "Sample: ATEX Zone 2 edge box, 2 UHF gate readers, 6 BLE gateways", mode: "virtual", zones: ["Cellar deck", "Riser balcony", "Main deck"], crew: 7 },
  SFN: { name: "SFN-EDGE-01", hardware: "Sample: IECEx edge box (on-site hardware, syncs over VSAT)", mode: "physical", zones: ["Wellhead deck", "Process deck"], crew: 5 },
  RTM: { name: "RTM-EDGE-01", hardware: "Sample: marine-rated edge box, 3 BLE gateways on the jetty", mode: "virtual", zones: ["Berth 3 underdeck", "Loading arms"], crew: 4 },
};

export async function seedEdge({ db, org }: { db: Client; org: string }) {
  const q = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
  await db.query("update sites set zone = 'restricted', camera_allowed = false where org_id = $1 and code = any($2)", [org, Object.keys(NODES)]);
  await db.query("update sites set zone = 'hazardous' where org_id = $1 and code = 'SDR'", [org]);

  // Tag registry for every scaffold on restricted and hazardous sites.
  const tags = await q<{ id: string; tag_no: string; code: string }>("select sc.id, sc.tag_no, si.code from scaffolds sc join sites si on si.id = sc.site_id where si.zone <> 'open' order by sc.tag_no");
  for (const t of tags) await db.query("update scaffolds set rfid_epc = $2, nfc_uid = $3 where id = $1", [t.id, epcFor(t.tag_no), nfcFor(t.tag_no)]);

  // Every worker carries a BLE/NFC access badge.
  await db.query("update workers set badge_uid = 'BDG-' || replace(employee_no, 'RGS-', '') where org_id = $1", [org]);
  const workers = await q<{ badge_uid: string; site: string | null }>("select w.badge_uid, si.code site from workers w left join sites si on si.id = w.current_site_id where w.org_id = $1 and w.status = 'active' order by w.employee_no", [org]);
  const pool = [...workers];
  const take = (code: string, n: number) => {
    const mine = pool.filter((w) => w.site === code);
    const rest = pool.filter((w) => !w.site || !Object.keys(NODES).includes(w.site));
    const pick = [...mine, ...rest].slice(0, n);
    for (const p of pick) pool.splice(pool.indexOf(p), 1);
    return pick.map((p) => p.badge_uid);
  };

  const now = Date.now();
  const at = (minAgo: number) => new Date(now - minAgo * 60000).toISOString();
  for (const [code, cfg] of Object.entries(NODES)) {
    const site = (await q<{ id: string; client_company_id: string }>("select id, client_company_id from sites where org_id = $1 and code = $2", [org, code]))[0];
    if (!site) continue;
    const keys = newKeyPair();
    const node = (await q<{ id: string }>(`insert into edge_nodes (org_id, client_company_id, site_id, name, hardware, public_key, mode, created_at) values ($1,$2,$3,$4,$5,$6,$7, now() - interval '30 days') returning id`,
      [org, site.client_company_id, site.id, cfg.name, cfg.hardware, keys.publicKey, cfg.mode]))[0].id;
    // A physical node's key lives in its TPM. For the sample, history is signed with a key that is then thrown away.
    if (cfg.mode === "virtual") await db.query("insert into edge_node_keys (edge_node_id, private_key) values ($1, $2)", [node, keys.privateKey]);

    const siteTags = tags.filter((t) => t.code === code);
    const badges = take(code, cfg.crew);
    const evs: (Omit<EventBody, "node" | "seq" | "prev_hash"> & { scaffold_id?: string })[] = [];
    evs.push({ kind: "node_boot", reader: "system", device_id: "edge", badge_id: null, tag_ref: null, payload: { firmware: "edge 1.4.2", clock: "GNSS-disciplined" }, recorded_at: at(11 * 60) });
    // Shift start: badges through the zone gates, one leaves early.
    badges.forEach((b, i) => evs.push({ kind: "zone_entry", reader: "ble", device_id: `BLE-GATE-${(i % 2) + 1}`, badge_id: b, tag_ref: null, payload: { zone: cfg.zones[i % cfg.zones.length], rssi: -60 - (i % 9) }, recorded_at: at(10 * 60 - i * 3) }));
    // Morning round: UHF reads of each tag by the inspector's handheld, plus NFC reads.
    siteTags.forEach((t, i) => {
      evs.push({ kind: "tag_read", reader: i % 3 === 2 ? "nfc" : "uhf_rfid", device_id: "HH-ATEX-4417", badge_id: null, tag_ref: i % 3 === 2 ? nfcFor(t.tag_no) : epcFor(t.tag_no), payload: { rssi: -48 - (i % 12), antenna: 1 }, recorded_at: at(8 * 60 - i * 7), scaffold_id: t.id });
    });
    if (badges.length > 3) evs.push({ kind: "zone_exit", reader: "ble", device_id: "BLE-GATE-1", badge_id: badges.at(-1)!, tag_ref: null, payload: { zone: cfg.zones[0], rssi: -63 }, recorded_at: at(3 * 60) });
    evs.sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));

    let prev = "GENESIS", seq = 0;
    for (const e of evs) {
      seq++;
      const s = signEvent({ ...e, node, seq, prev_hash: prev }, keys.privateKey);
      await db.query(
        `insert into field_events (org_id, client_company_id, site_id, edge_node_id, seq, kind, reader, device_id, badge_id, tag_ref, scaffold_id, payload, recorded_at, received_at, prev_hash, hash, signature, outcome)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, $13::timestamptz + interval '${cfg.mode === "physical" ? 40 : 1} seconds', $14,$15,$16,'ok')`,
        [org, site.client_company_id, site.id, node, seq, s.kind, s.reader, s.device_id, s.badge_id, s.tag_ref, e.scaffold_id ?? null, JSON.stringify(s.payload), s.recorded_at, s.prev_hash, s.hash, s.signature]);
      prev = s.hash;
    }
    await db.query("update edge_nodes set last_seq = $2, last_hash = $3, last_seen_at = now() - interval '2 minutes', last_sync_at = now() - interval '2 minutes' where id = $1", [node, seq, prev]);
  }
}
