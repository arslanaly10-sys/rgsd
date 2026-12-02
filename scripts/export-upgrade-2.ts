/* Export the sample data for the diary, equipment, signature modules, owner/partner views and worker kiosk from a freshly
 * seeded local database as SQL for an existing deployment. Foreign keys to rows that already exist there are written as
 * look-ups by natural key (project ref, site code, company name, email, employee no., tag no., area code), so the target's
 * UUIDs don't need to match. Rows of the new tables keep their local ids.
 *   npx tsx scripts/export-upgrade-2.ts <out-dir>      → 01-*.sql … (run in order, once) */
import { mkdirSync, writeFileSync } from "node:fs";
import { Client } from "pg";

const out = process.argv[2] ?? "upgrade-sql-2";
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

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: false });
  await c.connect();
  const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows as T[];
  // Dates as text so day columns don't shift through time zones.
  c.setTypeParser?.(1082, (v: string) => v);

  const keys = {
    client_companies: new Map((await q<{ id: string; name: string }>("select id, name from client_companies")).map((r) => [r.id, `(select id from client_companies where name = ${L(r.name)})`])),
    projects: new Map((await q<{ id: string; ref: string }>("select id, ref from projects")).map((r) => [r.id, `(select id from projects where ref = ${L(r.ref)})`])),
    sites: new Map((await q<{ id: string; code: string }>("select id, code from sites")).map((r) => [r.id, `(select id from sites where code = ${L(r.code)})`])),
    profiles: new Map((await q<{ id: string; email: string }>("select id, email from profiles")).map((r) => [r.id, `(select id from profiles where email = ${L(r.email)})`])),
    workers: new Map((await q<{ id: string; employee_no: string }>("select id, employee_no from workers")).map((r) => [r.id, `(select id from workers where employee_no = ${L(r.employee_no)})`])),
    scaffolds: new Map((await q<{ id: string; tag_no: string }>("select id, tag_no from scaffolds")).map((r) => [r.id, `(select id from scaffolds where tag_no = ${L(r.tag_no)})`])),
    project_areas: new Map((await q<{ id: string; ref: string; code: string }>("select a.id, p.ref, a.code from project_areas a join projects p on p.id = a.project_id")).map((r) =>
      [r.id, `(select a.id from project_areas a join projects p on p.id = a.project_id where p.ref = ${L(r.ref)} and a.code = ${L(r.code)})`])),
  } as Record<string, Map<string, string>>;

  const fks = async (table: string) => new Map((await q<{ col: string; ref: string }>(
    `select a.attname col, cl.relname ref from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
     join pg_class cl on cl.oid = k.confrelid where k.contype = 'f' and k.conrelid = $1::regclass`, [table])).map((r) => [r.col, r.ref]));
  const generated = async (table: string) => new Set((await q<{ col: string }>("select attname col from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated <> ''", [table])).map((r) => r.col));

  /** INSERT statements for every row the query returns, FKs to existing rows as look-ups. */
  async function dump(table: string, sql: string, opts: { conflict?: string; drop?: string[] } = {}) {
    const fk = await fks(table), gen = await generated(table);
    const rs = await q(sql);
    if (!rs.length) return `-- ${table}: no rows\n`;
    const cols = Object.keys(rs[0]).filter((k) => !gen.has(k) && !(opts.drop ?? []).includes(k));
    const val = (col: string, v: unknown) => {
      if (v === null || v === undefined) return "null";
      const ref = fk.get(col);
      if (ref === "organizations") return ORG;
      if (ref && keys[ref]) { const k = keys[ref].get(String(v)); if (!k) throw new Error(`${table}.${col}: no natural key for ${v}`); return k; }
      return L(v);
    };
    const lines = rs.map((r) => `insert into ${table} (${cols.join(", ")}) values (${cols.map((k) => val(k, r[k])).join(", ")})${opts.conflict ?? " on conflict do nothing"};`);
    return `-- ${table}: ${rs.length} rows\n${lines.join("\n")}\n`;
  }

  const files: [string, string][] = [];

  // 1. Companies and people the new views need (partners, their users), then updates to existing rows.
  let s = await dump("client_companies", "select * from client_companies where kind = 'partner'", { conflict: " on conflict do nothing" });
  s += await dump("profiles", "select p.* from profiles p join client_companies c on c.id = p.client_company_id where c.kind = 'partner'");
  const projects = await q<{ ref: string; service_lines: string[]; owner: string | null }>("select p.ref, p.service_lines, o.name owner from projects p left join client_companies o on o.id = p.owner_company_id");
  s += projects.map((p) => `update projects set service_lines = ${L(p.service_lines)}, owner_company_id = ${p.owner ? `(select id from client_companies where name = ${L(p.owner)})` : "null"} where ref = ${L(p.ref)};`).join("\n") + "\n";
  s += "update client_companies set kind = 'client' where kind is null;\n";
  const sc = await q<{ tag_no: string; rfid_epc: string | null; nfc_uid: string | null }>("select tag_no, rfid_epc, nfc_uid from scaffolds");
  s += "update scaffolds set rfid_epc = null, nfc_uid = null;\n" + sc.map((x) => `update scaffolds set rfid_epc = ${L(x.rfid_epc)}, nfc_uid = ${L(x.nfc_uid)} where tag_no = ${L(x.tag_no)};`).join("\n") + "\n";
  const w = await q<{ employee_no: string; badge_uid: string | null; pin_hash: string | null }>("select employee_no, badge_uid, pin_hash from workers");
  s += w.map((x) => `update workers set badge_uid = ${L(x.badge_uid)}, pin_hash = ${L(x.pin_hash)}, pin_set_at = ${x.pin_hash ? "now()" : "null"} where employee_no = ${L(x.employee_no)};`).join("\n") + "\n";
  s += await dump("project_areas", "select a.* from project_areas a where a.service_line = 'fireproofing'", { conflict: " on conflict do nothing" });
  files.push(["01-companies-updates.sql", s]);

  // 2. The week of daily records, replaced whole so timesheet, gate and delivery days line up with the diaries.
  files.push(["02-site-daily.sql", "delete from site_daily;\n" + await dump("site_daily", "select * from site_daily order by day, project_id, kind, ref", { drop: ["batch_id"] })]);

  // 3. Diaries.
  files.push(["03-diaries.sql", await dump("site_diaries", "select * from site_diaries order by day") + await dump("diary_lines", "select * from diary_lines order by diary_id, sort")]);

  // 4. Equipment and signature modules.
  files.push(["04-equipment.sql", await dump("equipment", "select * from equipment order by tag_no") + await dump("equipment_checks", "select * from equipment_checks order by checked_at")
    + await dump("material_shipments", "select * from material_shipments order by ref") + await dump("gate_checks", "select * from gate_checks order by checked_at")]);
  files.push(["05-cui.sql", await dump("cui_sensors", "select * from cui_sensors order by tag") + await dump("cui_readings", "select * from cui_readings order by sensor_id, at")]);

  // 5. Contracts, partner scopes, worker answers.
  files.push(["06-contract-partner-kiosk.sql", await dump("contract_clauses", "select * from contract_clauses") + await dump("partner_scopes", "select * from partner_scopes")
    + await dump("worker_acknowledgements", "select * from worker_acknowledgements")]);

  for (const [name, sql] of files) writeFileSync(`${out}/${name}`, `-- SAMPLE data (fictional). Generated by scripts/export-upgrade-2.ts\n${sql}`);
  console.log(files.map(([n, x]) => `${n} ${(x.length / 1024).toFixed(0)} KB`).join("\n"));
  await c.end();
})();
