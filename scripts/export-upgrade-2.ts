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

  const types = async (table: string) => new Map((await q<{ col: string; t: string }>("select attname col, format_type(atttypid, atttypmod) t from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped", [table])).map((r) => [r.col, r.t]));
  const NK: Record<string, string> = {
    client_companies: "(select id from client_companies where name = v.%)", projects: "(select id from projects where ref = v.%)", sites: "(select id from sites where code = v.%)",
    profiles: "(select id from profiles where email = v.%)", workers: "(select id from workers where employee_no = v.%)", scaffolds: "(select id from scaffolds where tag_no = v.%)",
    project_areas: "(select a.id from project_areas a join projects p on p.id = a.project_id where p.ref = split_part(v.%, '|', 1) and a.code = split_part(v.%, '|', 2))",
  };
  const nkOf: Record<string, Map<string, string>> = {
    client_companies: new Map((await q<{ id: string; k: string }>("select id, name k from client_companies")).map((r) => [r.id, r.k])),
    projects: new Map((await q<{ id: string; k: string }>("select id, ref k from projects")).map((r) => [r.id, r.k])),
    sites: new Map((await q<{ id: string; k: string }>("select id, code k from sites")).map((r) => [r.id, r.k])),
    profiles: new Map((await q<{ id: string; k: string }>("select id, email k from profiles")).map((r) => [r.id, r.k])),
    workers: new Map((await q<{ id: string; k: string }>("select id, employee_no k from workers")).map((r) => [r.id, r.k])),
    scaffolds: new Map((await q<{ id: string; k: string }>("select id, tag_no k from scaffolds")).map((r) => [r.id, r.k])),
    project_areas: new Map((await q<{ id: string; k: string }>("select a.id, p.ref || '|' || a.code k from project_areas a join projects p on p.id = a.project_id")).map((r) => [r.id, r.k])),
  };
  void keys;
  const T = (v: unknown): string => {
    if (v === null || v === undefined) return "null";
    if (v instanceof Date) return `'${v.toISOString()}'`;
    if (Array.isArray(v)) { const inner = `{${v.map((x) => `"${String(x).replace(/["\\]/g, "\\$&")}"`).join(",")}}`; return `'${inner.replace(/'/g, "''")}'`; }
    if (typeof v === "object") return `'${JSON.stringify(v).replace(/'/g, "''")}'`;
    return `'${String(v).replace(/'/g, "''")}'`;
  };

  /** One INSERT … SELECT … FROM (VALUES …) per table; FKs to existing rows resolved by natural key on the target. */
  async function dump(table: string, sql: string, opts: { drop?: string[] } = {}) {
    const fk = await fks(table), gen = await generated(table), ty = await types(table);
    const rs = await q(sql);
    if (!rs.length) return `-- ${table}: no rows\n`;
    const cols = Object.keys(rs[0]).filter((k) => !gen.has(k) && !(opts.drop ?? []).includes(k));
    const vcols = cols.filter((k) => fk.get(k) !== "organizations");
    const expr = (k: string) => {
      const ref = fk.get(k);
      if (ref === "organizations") return ORG;
      if (ref && NK[ref]) return NK[ref].replaceAll("%", k);
      return `v.${k}::${ty.get(k)}`;
    };
    const cell = (k: string, v: unknown) => {
      const ref = fk.get(k);
      if (v !== null && v !== undefined && ref && nkOf[ref]) { const n = nkOf[ref].get(String(v)); if (!n) throw new Error(`${table}.${k}: no natural key for ${v}`); return T(n); }
      if (v !== null && v !== undefined && ty.get(k)?.startsWith("json")) return `'${JSON.stringify(v).replace(/'/g, "''")}'`;
      return T(v);
    };
    const rowsSql = rs.map((r) => `(${vcols.map((k) => cell(k, r[k])).join(",")})`);
    const chunks: string[] = [];
    for (let i = 0; i < rowsSql.length; i += 400)
      chunks.push(`insert into ${table} (${cols.join(", ")}) select ${cols.map(expr).join(", ")} from (values\n${rowsSql.slice(i, i + 400).join(",\n")}\n) v(${vcols.join(", ")}) on conflict do nothing;`);
    return `-- ${table}: ${rs.length} rows\n${chunks.join("\n")}\n`;
  }

  const files: [string, string][] = [];

  // 1. Companies and people the new views need (partners, their users), then updates to existing rows.
  let s = await dump("client_companies", "select * from client_companies where kind = 'partner'");
  s += await dump("profiles", "select p.* from profiles p join client_companies c on c.id = p.client_company_id where c.kind = 'partner'");
  const projects = await q<{ ref: string; service_lines: string[]; owner: string | null }>("select p.ref, p.service_lines, o.name owner from projects p left join client_companies o on o.id = p.owner_company_id");
  s += projects.map((p) => `update projects set service_lines = ${L(p.service_lines)}, owner_company_id = ${p.owner ? `(select id from client_companies where name = ${L(p.owner)})` : "null"} where ref = ${L(p.ref)};`).join("\n") + "\n";
  s += "update client_companies set kind = 'client' where kind is null;\n";
  const sc = await q<{ tag_no: string; rfid_epc: string | null; nfc_uid: string | null }>("select tag_no, rfid_epc, nfc_uid from scaffolds");
  s += "update scaffolds set rfid_epc = null, nfc_uid = null;\n" + sc.map((x) => `update scaffolds set rfid_epc = ${L(x.rfid_epc)}, nfc_uid = ${L(x.nfc_uid)} where tag_no = ${L(x.tag_no)};`).join("\n") + "\n";
  const w = await q<{ employee_no: string; badge_uid: string | null; pin_hash: string | null }>("select employee_no, badge_uid, pin_hash from workers");
  s += w.map((x) => `update workers set badge_uid = ${L(x.badge_uid)}, pin_hash = ${L(x.pin_hash)}, pin_set_at = ${x.pin_hash ? "now()" : "null"} where employee_no = ${L(x.employee_no)};`).join("\n") + "\n";
  s += await dump("project_areas", "select a.* from project_areas a where a.service_line = 'fireproofing'");
  files.push(["01-companies-updates.sql", s]);

  // 2. The week of daily records, replaced whole so timesheet, gate and delivery days line up with the diaries.
  // (Daily records on the target are kept as they are; diaries carry their own lines.)

  // 3. Diaries.
  files.push(["03-diaries.sql", await dump("site_diaries", "select * from site_diaries where day > (select max(day) - 3 from site_diaries) order by day") + await dump("diary_lines", "select l.* from diary_lines l join site_diaries d on d.id = l.diary_id where d.day > (select max(day) - 3 from site_diaries) order by l.diary_id, l.sort", { drop: ["id"] })]);

  // 4. Equipment and signature modules.
  files.push(["04-equipment.sql", await dump("equipment", "select * from equipment order by tag_no") + await dump("equipment_checks", "select * from equipment_checks order by checked_at")
    + await dump("material_shipments", "select * from material_shipments order by ref") + await dump("gate_checks", "select * from gate_checks order by checked_at")]);
  files.push(["05-cui.sql", await dump("cui_sensors", "select * from cui_sensors order by tag") + await dump("cui_readings", "select * from (select r.*, row_number() over (partition by sensor_id order by at) n from cui_readings r) x where n % 2 = 1 order by sensor_id, at", { drop: ["n"] })]);

  // 5. Contracts (the same 15 clauses on every project), partner scopes, worker answers.
  const cl = await q<{ clause_no: string; title: string; body: string }>("select distinct clause_no, title, body from contract_clauses order by 1");
  const clausesSql = `insert into contract_clauses (org_id, client_company_id, project_id, clause_no, title, body) select p.org_id, p.client_company_id, p.id, v.no, v.title, v.body from projects p cross join (values\n${cl.map((c) => `(${L(c.clause_no)},${L(c.title)},${L(c.body)})`).join(",\n")}\n) v(no, title, body) on conflict do nothing;\n`;
  files.push(["06-contract-partner-kiosk.sql", clausesSql + await dump("partner_scopes", "select * from partner_scopes")
    + await dump("worker_acknowledgements", "select * from worker_acknowledgements")]);

  for (const [name, sql] of files) writeFileSync(`${out}/${name}`, `-- SAMPLE data (fictional). Generated by scripts/export-upgrade-2.ts\n${sql}`);
  console.log(files.map(([n, x]) => `${n} ${(x.length / 1024).toFixed(0)} KB`).join("\n"));
  await c.end();
})();
