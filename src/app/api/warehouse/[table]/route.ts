import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getSession } from "@/lib/auth";
import { rows, withSystem, withUser, type Db } from "@/lib/db";

/*
 * Warehouse feed (star schema) for Power BI / Fabric / any BI tool: CSV or JSON.
 * Signed-in users get exactly what RLS lets them see (a client gets only its own company).
 * A BI gateway uses "Authorization: Bearer WAREHOUSE_KEY" and reads the whole organisation.
 */
const TABLES: Record<string, string> = {
  metrics_daily: `select m.day, si.code site_code, cc.name client, m.service_line, m.invoiced, m.collected, m.earned_value, m.planned_value, m.manhours, m.headcount, m.saudi_headcount,
    m.inspections, m.tags_green, m.tags_yellow, m.tags_red, m.findings_open, m.near_misses, m.recordables, m.source
    from metrics_daily m join sites si on si.id = m.site_id join client_companies cc on cc.id = m.client_company_id where m.day >= current_date - $1::int order by m.day, si.code`,
  dim_site: "select si.code site_code, si.name, cc.name client, si.type, si.city, si.region, si.zone, si.camera_allowed, si.lat, si.lng from sites si join client_companies cc on cc.id = si.client_company_id where $1::int > 0 order by si.code",
  dim_project: "select p.ref, p.name, si.code site_code, cc.name client, array_to_string(p.service_lines, '|') service_lines, p.status, p.contract_value, p.start_date, p.end_date from projects p join sites si on si.id = p.site_id join client_companies cc on cc.id = p.client_company_id where $1::int > 0 order by p.ref",
  fact_invoices: "select i.ref, si.code site_code, cc.name client, i.kind, i.status, i.subtotal, i.vat, i.total, i.issued_at::date issued_on, i.due_date, (select sum(amount) from payments p where p.invoice_id = i.id) paid from invoices i left join sites si on si.id = i.site_id join client_companies cc on cc.id = i.client_company_id where coalesce(i.issued_at, i.created_at) >= current_date - $1::int order by i.ref",
  fact_inspections: "select i.inspected_at, sc.tag_no, si.code site_code, i.type, i.result, i.ai_suggested_result from inspections i join scaffolds sc on sc.id = i.scaffold_id join sites si on si.id = sc.site_id where i.inspected_at >= current_date - $1::int order by i.inspected_at",
  fact_field_events: "select fe.recorded_at, si.code site_code, en.name edge_node, fe.seq, fe.kind, fe.reader, fe.device_id, fe.badge_id, fe.tag_ref, fe.outcome, fe.hash from field_events fe join sites si on si.id = fe.site_id join edge_nodes en on en.id = fe.edge_node_id where fe.recorded_at >= current_date - $1::int order by fe.recorded_at",
};

const csv = (list: Record<string, unknown>[]) => {
  if (!list.length) return "";
  const cols = Object.keys(list[0]);
  const cell = (v: unknown) => { const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(","), ...list.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
};

export async function GET(req: Request, ctx: { params: Promise<{ table: string }> }) {
  const { table } = await ctx.params;
  const sql = TABLES[table];
  if (!sql) return NextResponse.json({ error: "Unknown table", tables: Object.keys(TABLES) }, { status: 404 });
  const u = new URL(req.url);
  const days = Math.min(730, Math.max(1, Number(u.searchParams.get("days")) || 365));
  const auth = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const key = process.env.WAREHOUSE_KEY ?? "";
  const byKey = key.length >= 24 && auth.length === key.length && timingSafeEqual(Buffer.from(auth), Buffer.from(key));
  const s = byKey ? null : await getSession();
  if (!byKey && !s) return NextResponse.json({ error: "Sign in, or send the warehouse key." }, { status: 401 });
  if (s && !s.isStaff && s.trustLevel < 3) return NextResponse.json({ error: "The warehouse feed opens at trust level 3 (Integrated)." }, { status: 403 });
  const run = (db: Db) => rows<Record<string, unknown>>(db, sql, [days]);
  const data = byKey ? await withSystem(run) : await withUser(s!, run);
  if (u.searchParams.get("format") === "json") return NextResponse.json({ table, rows: data });
  return new NextResponse(csv(data), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="onesite_${table}.csv"` } });
}
