/* Export the sample data added in this release (restricted sites, command centre, trust/CRM/connectors) from a freshly
 * seeded local database as SQL that applies to an existing deployment. Rows are matched by natural keys (site code,
 * tag number, employee number, email, company name, opportunity ref), so UUIDs on the target don't need to match.
 * Edge node ids are kept, because every signed ledger record includes its node id.
 *   npx tsx scripts/export-upgrade.ts <out-dir>
 * Writes 01-structure.sql … NN-*.sql; each file is safe to run once (guarded by "only if empty" checks). */
import { mkdirSync, writeFileSync } from "node:fs";
import { Client } from "pg";

const out = process.argv[2] ?? "upgrade-sql";
mkdirSync(out, { recursive: true });
const L = (v: unknown): string => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v instanceof Date) return `'${v.toISOString()}'`;
  if (Array.isArray(v)) return `array[${v.map(L).join(",")}]::text[]`;
  if (typeof v === "object") return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
};
const ORG = "(select id from organizations order by created_at limit 1)";
const SITE = (code: string) => `(select id from sites where code = ${L(code)})`;
const CC_OF_SITE = (code: string) => `(select client_company_id from sites where code = ${L(code)})`;
const CC = (name: string | null) => (name ? `(select id from client_companies where name = ${L(name)})` : "null");
const WHO = (email: string | null) => (email ? `(select id from profiles where email = ${L(email)})` : "null");

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: false });
  await c.connect();
  const q = async <T,>(sql: string) => (await c.query(sql)).rows as T[];
  const files: [string, string[]][] = [];

  // 1. Tag registry, zones, badges (updates by natural key)
  const s1: string[] = [];
  for (const s of await q<{ code: string; zone: string; camera_allowed: boolean }>("select code, zone, camera_allowed from sites where zone <> 'open'")) s1.push(`update sites set zone = ${L(s.zone)}, camera_allowed = ${L(s.camera_allowed)} where code = ${L(s.code)};`);
  for (const t of await q<{ tag_no: string; rfid_epc: string; nfc_uid: string }>("select tag_no, rfid_epc, nfc_uid from scaffolds where rfid_epc is not null")) s1.push(`update scaffolds set rfid_epc = ${L(t.rfid_epc)}, nfc_uid = ${L(t.nfc_uid)} where tag_no = ${L(t.tag_no)};`);
  s1.push("update workers set badge_uid = 'BDG-' || replace(employee_no, 'RGS-', '') where badge_uid is null;");
  files.push(["01-tags-zones-badges", s1]);

  // 2. Edge nodes, keys, ledger (guarded: only if no nodes yet)
  const s2: string[] = ["do $$ begin if exists (select 1 from edge_nodes) then raise exception 'edge_nodes already populated'; end if; end $$;"];
  for (const n of await q<{ id: string; code: string; name: string; hardware: string; public_key: string; mode: string; last_seq: string; last_hash: string; private_key: string | null }>(
    "select en.id, si.code, en.name, en.hardware, en.public_key, en.mode, en.last_seq, en.last_hash, k.private_key from edge_nodes en join sites si on si.id = en.site_id left join edge_node_keys k on k.edge_node_id = en.id where en.hardware not like 'Paired%'")) {
    s2.push(`insert into edge_nodes (id, org_id, client_company_id, site_id, name, hardware, public_key, mode, last_seq, last_hash, last_seen_at, last_sync_at, created_at) values (${L(n.id)}, ${ORG}, ${CC_OF_SITE(n.code)}, ${SITE(n.code)}, ${L(n.name)}, ${L(n.hardware)}, ${L(n.public_key)}, ${L(n.mode)}, ${n.last_seq}, ${L(n.last_hash)}, now() - interval '2 minutes', now() - interval '2 minutes', now() - interval '30 days');`);
    if (n.private_key) s2.push(`insert into edge_node_keys (edge_node_id, private_key) values (${L(n.id)}, ${L(n.private_key)});`);
  }
  for (const e of await q<{ code: string; node: string; seq: string; kind: string; reader: string; device_id: string | null; badge_id: string | null; tag_ref: string | null; tag_no: string | null; payload: unknown; recorded_at: string; received_at: string; prev_hash: string; hash: string; signature: string; outcome: string | null }>(
    `select si.code, fe.edge_node_id node, fe.seq, fe.kind, fe.reader, fe.device_id, fe.badge_id, fe.tag_ref, sc.tag_no, fe.payload,
       to_char(fe.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') recorded_at, to_char(fe.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') received_at, fe.prev_hash, fe.hash, fe.signature, fe.outcome
     from field_events fe join sites si on si.id = fe.site_id join edge_nodes en on en.id = fe.edge_node_id left join scaffolds sc on sc.id = fe.scaffold_id where en.hardware not like 'Paired%' order by fe.edge_node_id, fe.seq`)) {
    s2.push(`insert into field_events (org_id, client_company_id, site_id, edge_node_id, seq, kind, reader, device_id, badge_id, tag_ref, scaffold_id, payload, recorded_at, received_at, prev_hash, hash, signature, outcome) values (${ORG}, ${CC_OF_SITE(e.code)}, ${SITE(e.code)}, ${L(e.node)}, ${e.seq}, ${L(e.kind)}, ${L(e.reader)}, ${L(e.device_id)}, ${L(e.badge_id)}, ${L(e.tag_ref)}, ${e.tag_no ? `(select id from scaffolds where tag_no = ${L(e.tag_no)})` : "null"}, ${L(e.payload)}, ${L(e.recorded_at)}, ${L(e.received_at)}, ${L(e.prev_hash)}, ${L(e.hash)}, ${L(e.signature)}, ${L(e.outcome)});`);
  }
  files.push(["02-edge-ledger", s2]);

  // 3. Command centre facts (chunked) and schedules
  const m = await q<Record<string, unknown> & { code: string }>("select si.code, m.day::text, m.service_line, m.invoiced, m.collected, m.earned_value, m.planned_value, m.manhours, m.headcount, m.saudi_headcount, m.inspections, m.tags_green, m.tags_yellow, m.tags_red, m.findings_open, m.near_misses, m.recordables from metrics_daily m join sites si on si.id = m.site_id where m.source = 'sample' order by si.code, m.day");
  const cols = ["day", "service_line", "invoiced", "collected", "earned_value", "planned_value", "manhours", "headcount", "saudi_headcount", "inspections", "tags_green", "tags_yellow", "tags_red", "findings_open", "near_misses", "recordables"];
  for (let i = 0; i < m.length; i += 600) {
    const chunk = m.slice(i, i + 600);
    files.push([`03-metrics-${String(i / 600 + 1).padStart(2, "0")}`, [`insert into metrics_daily (org_id, client_company_id, site_id, ${cols.join(", ")}, source) select ${ORG}, s.client_company_id, s.id, v.day::date, v.service_line, v.invoiced::numeric, v.collected::numeric, v.earned_value::numeric, v.planned_value::numeric, v.manhours::numeric, v.headcount::int, v.saudi_headcount::int, v.inspections::int, v.tags_green::int, v.tags_yellow::int, v.tags_red::int, v.findings_open::int, v.near_misses::int, v.recordables::int, 'sample'
  from (values ${chunk.map((r) => `(${L(r.code)}, ${cols.map((k) => L(String(r[k]))).join(", ")})`).join(",\n")}) v(code, ${cols.join(", ")}) join sites s on s.code = v.code on conflict do nothing;`]]);
  }
  const s3: string[] = ["do $$ begin if exists (select 1 from report_schedules) then raise exception 'report_schedules already populated'; end if; end $$;"];
  for (const r of await q<{ owner: string; company: string | null; kind: string; site: string | null; cadence: string; send_at: string; channel: string; recipients: string[] }>(
    "select p.email owner, cc.name company, rs.kind, si.code site, rs.cadence, rs.send_at, rs.channel, rs.recipients from report_schedules rs join profiles p on p.id = rs.owner_id left join client_companies cc on cc.id = rs.client_company_id left join sites si on si.id = rs.site_id"))
    s3.push(`insert into report_schedules (org_id, client_company_id, owner_id, kind, site_id, cadence, send_at, channel, recipients) values (${ORG}, ${CC(r.company)}, ${WHO(r.owner)}, ${L(r.kind)}, ${r.site ? SITE(r.site) : "null"}, ${L(r.cadence)}, ${L(r.send_at)}, ${L(r.channel)}, ${L(r.recipients)});`);
  files.push(["04-report-schedules", s3]);

  // 4. Trust ladder, connectors, runs, CRM
  const s4: string[] = ["do $$ begin if exists (select 1 from crm_opportunities) or exists (select 1 from trust_events) then raise exception 'trust/CRM already populated'; end if; end $$;"];
  for (const cc of await q<{ name: string; trust_level: number; months_since: number; months_client: number; vendor_code: string | null; email_domain: string | null; sso: unknown; branding: unknown; dsa: boolean; dsa_version: string | null }>(
    `select name, trust_level, round(extract(epoch from now() - trust_since) / 2592000)::int months_since, round(extract(epoch from now() - created_at) / 2592000)::int months_client, vendor_code, email_domain, sso, branding, dsa_signed_at is not null dsa, dsa_version from client_companies where name like '%(Sample)'`))
    s4.push(`update client_companies set trust_level = ${cc.trust_level}, trust_since = now() - make_interval(months => ${cc.months_since}), created_at = now() - make_interval(months => ${cc.months_client}), vendor_code = ${L(cc.vendor_code)}, email_domain = ${L(cc.email_domain)}, sso = ${L(cc.sso)}, branding = ${L(cc.branding)}, dsa_signed_at = ${cc.dsa ? "now() - interval '11 months'" : "null"}, dsa_version = ${L(cc.dsa_version)} where name = ${L(cc.name)};`);
  for (const t of await q<{ company: string; from_level: number; to_level: number; reason: string; by: string | null; months: number }>(
    "select cc.name company, te.from_level, te.to_level, te.reason, p.email by, round(extract(epoch from now() - te.created_at) / 2592000)::int months from trust_events te join client_companies cc on cc.id = te.client_company_id left join profiles p on p.id = te.decided_by where cc.name like '%(Sample)'"))
    s4.push(`insert into trust_events (org_id, client_company_id, from_level, to_level, reason, decided_by, created_at) values (${ORG}, ${CC(t.company)}, ${t.from_level}, ${t.to_level}, ${L(t.reason)}, ${WHO(t.by)}, now() - make_interval(months => ${t.months}));`);
  for (const k of await q<{ company: string | null; kind: string; category: string; name: string; status: string; config: unknown; mapping: unknown; direction: string; synced: boolean; runs: unknown }>(
    `select cc.name company, k.kind, k.category, k.name, k.status, k.config, k.mapping, k.direction, k.last_sync_at is not null synced,
       (select coalesce(json_agg(json_build_object('entity', r.entity, 'direction', r.direction, 'records', r.records, 'ok', r.ok, 'failed', r.failed, 'log', r.log, 'days', round(extract(epoch from now() - r.started_at) / 86400))), '[]') from connector_runs r where r.connector_id = k.id) runs
     from connectors k left join client_companies cc on cc.id = k.client_company_id where cc.name is null or cc.name like '%(Sample)'`)) {
    s4.push(`with k as (insert into connectors (org_id, client_company_id, kind, category, name, status, config, mapping, direction, last_sync_at) values (${ORG}, ${CC(k.company)}, ${L(k.kind)}, ${L(k.category)}, ${L(k.name)}, ${L(k.status)}, ${L(k.config)}, ${L(k.mapping)}, ${L(k.direction)}, ${k.synced ? "now() - interval '3 hours'" : "null"}) returning id)
  insert into connector_runs (org_id, connector_id, entity, direction, records, ok, failed, log, started_at, finished_at, started_by) select ${ORG}, k.id, r->>'entity', r->>'direction', (r->>'records')::int, (r->>'ok')::int, (r->>'failed')::int, r->'log', now() - make_interval(days => (r->>'days')::int), now() - make_interval(days => (r->>'days')::int), ${WHO("admin@demo.rgs")} from k, jsonb_array_elements(${L(k.runs)}) r;`);
  }
  for (const o of await q<{ ref: string; company: string | null; account_name: string; title: string; stage: string; value: string; probability: number; service_lines: string[]; source: string; close_in: number; owner: string | null; next_step: string | null; tender_ref: string | null; lost_reason: string | null; external_ids: unknown; acts: unknown }>(
    `select o.ref, cc.name company, o.account_name, o.title, o.stage, o.value, o.probability, o.service_lines, o.source, (o.close_date - current_date) close_in, p.email owner, o.next_step, o.tender_ref, o.lost_reason, o.external_ids,
       (select coalesce(json_agg(json_build_object('kind', a.kind, 'body', a.body, 'by', pp.email, 'days', round(extract(epoch from now() - a.created_at) / 86400))), '[]') from crm_activities a left join profiles pp on pp.id = a.by_id where a.opportunity_id = o.id) acts
     from crm_opportunities o left join client_companies cc on cc.id = o.client_company_id left join profiles p on p.id = o.owner_id order by o.ref`)) {
    s4.push(`with o as (insert into crm_opportunities (org_id, client_company_id, ref, account_name, title, stage, value, probability, service_lines, source, close_date, owner_id, next_step, tender_ref, lost_reason, external_ids, created_at) values (${ORG}, ${CC(o.company)}, ${L(o.ref)}, ${L(o.account_name)}, ${L(o.title)}, ${L(o.stage)}, ${o.value}, ${o.probability}, ${L(o.service_lines)}, ${L(o.source)}, current_date + ${o.close_in}, ${WHO(o.owner)}, ${L(o.next_step)}, ${L(o.tender_ref)}, ${L(o.lost_reason)}, ${L(o.external_ids)}, now() - interval '40 days') returning id)
  insert into crm_activities (org_id, opportunity_id, kind, body, by_id, created_at) select ${ORG}, o.id, a->>'kind', a->>'body', (select id from profiles where email = a->>'by'), now() - make_interval(days => (a->>'days')::int) from o, jsonb_array_elements(${L(o.acts)}) a;`);
  }
  files.push(["05-trust-connectors-crm", s4]);

  for (const [name, stmts] of files) writeFileSync(`${out}/${name}.sql`, stmts.join("\n") + "\n");
  console.log(files.map(([n, s]) => `${n}: ${s.length} statement(s), ${Math.round(s.join("\n").length / 1024)} KB`).join("\n"));
  await c.end();
})();
