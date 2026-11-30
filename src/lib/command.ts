import "server-only";
import type { Session } from "./auth";
import { rows, withSystem, withUser, type Db } from "./db";

/*
 * Command centre: one query layer for the executive dashboards, the client's portfolio view, the daily report and the
 * warehouse feed. Everything reads through RLS, so a client executive gets the same screen scoped to their company.
 */

export type Filters = { days: number; site?: string };
const n = (v: unknown) => Number(v ?? 0);

function buckets(days: number) {
  const step = days <= 31 ? 1 : 7;
  const out: { from: string; label: string }[] = [];
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  for (let d = days; d > 0; d -= step) {
    const f = new Date(end.getTime() - d * 864e5);
    out.push({ from: f.toISOString().slice(0, 10), label: f.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) });
  }
  return { step, out };
}

export async function commandCentre(s: Session, f: Filters) {
  const { step, out: bk } = buckets(f.days);
  return withUser(s, async (db) => {
    const site = f.site ? (await rows<{ id: string; code: string; name: string }>(db, "select id, code, name from sites where code = $1", [f.site]))[0] : undefined;
    const sid = site?.id ?? null;
    const since = bk[0].from;
    const series = await rows<{ b: number; invoiced: string; collected: string; earned: string; planned: string; manhours_s: string; manhours_w: string; manhours_i: string; near: number; rec: number; insp: number }>(db,
      `select floor((day - $1::date) / $2)::int b, sum(invoiced) invoiced, sum(collected) collected, sum(earned_value) earned, sum(planned_value) planned,
         sum(manhours) filter (where service_line = 'scaffolding') manhours_s, sum(manhours) filter (where service_line = 'waterproofing') manhours_w, sum(manhours) filter (where service_line = 'insulation') manhours_i,
         sum(near_misses)::int near, sum(recordables)::int rec, sum(inspections)::int insp
       from metrics_daily where day >= $1 and ($3::uuid is null or site_id = $3) group by 1 order by 1`, [since, step, sid]);
    const at = (i: number) => series.find((r) => r.b === i);
    const cum = (k: "invoiced" | "collected" | "earned" | "planned") => { let a = 0; return bk.map((_, i) => (a += n(at(i)?.[k]))); };
    const per = (k: keyof (typeof series)[number]) => bk.map((_, i) => n(at(i)?.[k]));

    const sites = await rows<{ code: string; name: string; client: string; earned: string; planned: string; collected: string; invoiced: string; head: number; saudi: number; near: number; rec: number; findings: number; green: number; tags: number }>(db,
      `with last as (select site_id, max(day) d from metrics_daily where day >= $1 group by site_id)
       select si.code, si.name, cc.name client, sum(m.earned_value) earned, sum(m.planned_value) planned, sum(m.collected) collected, sum(m.invoiced) invoiced,
         (select sum(headcount)::int from metrics_daily x join last on last.site_id = x.site_id and x.day = last.d where x.site_id = si.id) head,
         (select sum(saudi_headcount)::int from metrics_daily x join last on last.site_id = x.site_id and x.day = last.d where x.site_id = si.id) saudi,
         sum(m.near_misses)::int near, sum(m.recordables)::int rec,
         (select count(*)::int from findings fi join projects p on p.id = fi.project_id where p.site_id = si.id and fi.status not in ('closed','rejected')) findings,
         (select count(*)::int from scaffolds sc where sc.site_id = si.id and sc.status = 'green') green,
         (select count(*)::int from scaffolds sc where sc.site_id = si.id and sc.status in ('green','yellow','red')) tags
       from metrics_daily m join sites si on si.id = m.site_id join client_companies cc on cc.id = si.client_company_id
       where m.day >= $1 group by si.id, si.code, si.name, cc.name order by sum(m.earned_value) desc`, [since]);

    const tags = await rows<{ status: string; c: number }>(db, "select status, count(*)::int c from scaffolds where status in ('green','yellow','red') and ($1::uuid is null or site_id = $1) group by 1", [sid]);
    const heatDays = 14;
    const heat = await rows<{ code: string; d: string; c: number }>(db,
      `select si.code, to_char(m.day, 'YYYY-MM-DD') d, sum(m.inspections)::int c from metrics_daily m join sites si on si.id = m.site_id
       where m.day > current_date - $1::int and ($2::uuid is null or m.site_id = $2) group by 1, 2`, [heatDays, sid]);
    const heatCols = Array.from({ length: heatDays }, (_, i) => new Date(Date.now() - (heatDays - i) * 864e5).toISOString().slice(0, 10));
    const heatRows = [...new Set(heat.map((h) => h.code))].sort();

    const ageing = await rows<{ bucket: string; amt: string }>(db,
      `with open as (select i.total - coalesce((select sum(amount) from payments p where p.invoice_id = i.id), 0) bal, current_date - i.due_date late
                     from invoices i where i.status = 'issued' and ($1::uuid is null or i.site_id = $1))
       select case when late <= 0 then 'Not due' when late <= 30 then '1–30 days' when late <= 60 then '31–60 days' when late <= 90 then '61–90 days' else '90+ days' end bucket, sum(bal) amt
       from open where bal > 0 group by 1`, [sid]);
    const AGE = ["Not due", "1–30 days", "31–60 days", "61–90 days", "90+ days"];

    const totals = {
      invoiced: cum("invoiced").at(-1) ?? 0, collected: cum("collected").at(-1) ?? 0, earned: cum("earned").at(-1) ?? 0, planned: cum("planned").at(-1) ?? 0,
      head: sites.filter((x) => !site || x.code === site.code).reduce((a, x) => a + n(x.head), 0),
      saudi: sites.filter((x) => !site || x.code === site.code).reduce((a, x) => a + n(x.saudi), 0),
      near: per("near").reduce((a, b) => a + b, 0), rec: per("rec").reduce((a, b) => a + b, 0), insp: per("insp").reduce((a, b) => a + b, 0),
    };
    const lastRecordable = await rows<{ d: string | null }>(db, "select max(day)::text d from metrics_daily where recordables > 0 and ($1::uuid is null or site_id = $1)", [sid]);

    return {
      site, step, labels: bk.map((b) => b.label),
      cash: { invoiced: cum("invoiced"), collected: cum("collected") },
      value: { earned: cum("earned"), planned: cum("planned") },
      manhours: { scaffolding: per("manhours_s"), waterproofing: per("manhours_w"), insulation: per("manhours_i") },
      tags: ["green", "yellow", "red"].map((k) => ({ key: k, value: tags.find((t) => t.status === k)?.c ?? 0 })),
      heat: { rows: heatRows, cols: heatCols, values: heatRows.map((r) => heatCols.map((c) => heat.find((h) => h.code === r && h.d === c)?.c ?? 0)) },
      ageing: AGE.map((b) => ({ label: b, value: n(ageing.find((a) => a.bucket === b)?.amt) })),
      sites: sites.map((x) => ({ ...x, spi: n(x.planned) ? n(x.earned) / n(x.planned) : 1, greenPct: x.tags ? x.green / x.tags : 1, saudiPct: x.head ? x.saudi / x.head : 0 })),
      totals: { ...totals, spi: totals.planned ? totals.earned / totals.planned : 1, saudiPct: totals.head ? totals.saudi / totals.head : 0, collectionRate: totals.invoiced ? totals.collected / totals.invoiced : 0,
        daysSinceRecordable: lastRecordable[0]?.d ? Math.floor((Date.now() - new Date(lastRecordable[0].d).getTime()) / 864e5) : null },
      forecast: await forecasts(db, sid),
    };
  });
}

/** Explainable predictions: each one says how it was worked out. */
async function forecasts(db: Db, sid: string | null) {
  // Cash: each open invoice lands on its due date plus that client's average payment delay so far.
  const delay = await rows<{ client_company_id: string; name: string; d: string | null }>(db,
    `select cc.id client_company_id, cc.name, avg(p.paid_on - i.due_date)::numeric(6,1)::text d from client_companies cc
       left join invoices i on i.client_company_id = cc.id left join payments p on p.invoice_id = i.id group by cc.id, cc.name`);
  const open = await rows<{ client_company_id: string; due: string | null; bal: string }>(db,
    `select i.client_company_id, i.due_date::text due, i.total - coalesce((select sum(amount) from payments p where p.invoice_id = i.id), 0) bal
     from invoices i where i.status = 'issued' and ($1::uuid is null or i.site_id = $1)`, [sid]);
  const weeks = Array.from({ length: 8 }, (_, i) => ({ label: `Wk ${i + 1}`, value: 0 }));
  let beyond = 0;
  for (const o of open.filter((x) => n(x.bal) > 0)) {
    const lag = Math.max(0, n(delay.find((d) => d.client_company_id === o.client_company_id)?.d ?? 30));
    const when = (o.due ? new Date(o.due).getTime() : Date.now()) + lag * 864e5;
    const w = Math.max(0, Math.floor((when - Date.now()) / (7 * 864e5)));
    if (w < 8) weeks[w].value += n(o.bal); else beyond += n(o.bal);
  }
  // Programme: schedule performance over the last 30 days projects each project's finish date.
  const projects = await rows<{ id: string; ref: string; name: string; site: string; start_date: string; end_date: string; earned: string; planned: string; findings: number }>(db,
    `select p.id, p.ref, p.name, si.code site, p.start_date::text, p.end_date::text,
       (select sum(earned_value) from metrics_daily m where m.site_id = p.site_id and m.day > current_date - 30) earned,
       (select sum(planned_value) from metrics_daily m where m.site_id = p.site_id and m.day > current_date - 30) planned,
       (select count(*)::int from findings fi where fi.project_id = p.id and fi.status not in ('closed','rejected')) findings
     from projects p join sites si on si.id = p.site_id where p.status = 'active' and p.start_date is not null and p.end_date is not null and ($1::uuid is null or p.site_id = $1) order by p.ref`, [sid]);
  const slip = projects.map((p) => {
    const spi = n(p.planned) ? Math.max(0.3, n(p.earned) / n(p.planned)) : 1;
    const start = new Date(p.start_date).getTime(), end = new Date(p.end_date).getTime(), now = Date.now();
    const remaining = Math.max(0, end - Math.max(now, start));
    const forecastEnd = new Date(Math.max(now, start) + remaining / spi);
    const days = Math.round((forecastEnd.getTime() - end) / 864e5);
    return { ...p, spi, forecastEnd: forecastEnd.toISOString().slice(0, 10), slipDays: days, risk: days > 21 || p.findings > 3 ? "high" : days > 7 ? "medium" : "low" };
  }).sort((a, b) => b.slipDays - a.slipDays);
  // Workload: scaffold inspections falling due, and certificates expiring.
  const due = await rows<{ d: string; c: number }>(db,
    `select next_inspection_due::text d, count(*)::int c from scaffolds where status in ('green','yellow') and next_inspection_due between current_date and current_date + 13 and ($1::uuid is null or site_id = $1) group by 1`, [sid]);
  const dueDays = Array.from({ length: 14 }, (_, i) => { const d = new Date(Date.now() + i * 864e5).toISOString().slice(0, 10); return { label: d.slice(5), value: due.find((x) => x.d === d)?.c ?? 0 }; });
  const certs = await rows<{ c: number }>(db, "select count(*)::int c from certifications where expires_on between current_date and current_date + 60");
  return {
    cash: weeks, beyond, delays: delay.filter((d) => d.d !== null).map((d) => ({ name: d.name, days: n(d.d) })),
    slip, inspectionsDue: dueDays, certsExpiring: certs[0]?.c ?? 0,
  };
}

/** Refresh today's live row per site and service line from the operational tables (run by the nightly tick and on demand). */
export async function refreshTodayMetrics() {
  return withSystem(async (db) => {
    const r = await db.query(`
      with s as (select si.id site_id, si.org_id, si.client_company_id from sites si where si.status = 'active'),
      lines as (select s.*, l service_line from s cross join unnest(array['scaffolding','waterproofing','insulation']) l)
      insert into metrics_daily (org_id, client_company_id, site_id, day, service_line, invoiced, collected, earned_value, planned_value, manhours, headcount, saudi_headcount, inspections, tags_green, tags_yellow, tags_red, findings_open, near_misses, recordables, source)
      select l.org_id, l.client_company_id, l.site_id, current_date, l.service_line,
        case when l.service_line = 'scaffolding' then coalesce((select sum(total) from invoices i where i.site_id = l.site_id and i.issued_at::date = current_date), 0) else 0 end,
        case when l.service_line = 'scaffolding' then coalesce((select sum(p.amount) from payments p join invoices i on i.id = p.invoice_id where i.site_id = l.site_id and p.paid_on = current_date), 0) else 0 end,
        coalesce((select sum(pe.qty * pa.rate) from progress_entries pe join project_areas pa on pa.id = pe.area_id join projects p on p.id = pe.project_id where p.site_id = l.site_id and pa.service_line = l.service_line and pe.entry_date = current_date), 0),
        coalesce((select planned_value from metrics_daily m where m.site_id = l.site_id and m.service_line = l.service_line and m.day = current_date - 7), 0),
        coalesce((select count(*) * 10 from workers w where w.current_site_id = l.site_id and w.status = 'active'), 0) * case when l.service_line = 'scaffolding' then 1 else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from workers w where w.current_site_id = l.site_id and w.status = 'active') else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from workers w where w.current_site_id = l.site_id and w.status = 'active' and w.nationality = 'Saudi Arabia') else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from inspections ins join scaffolds sc on sc.id = ins.scaffold_id where sc.site_id = l.site_id and ins.inspected_at::date = current_date) else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from scaffolds sc where sc.site_id = l.site_id and sc.status = 'green') else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from scaffolds sc where sc.site_id = l.site_id and sc.status = 'yellow') else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from scaffolds sc where sc.site_id = l.site_id and sc.status = 'red') else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from findings fi join projects p on p.id = fi.project_id where p.site_id = l.site_id and fi.status not in ('closed','rejected')) else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from incidents x where x.site_id = l.site_id and x.kind = 'near_miss' and x.occurred_at::date = current_date) else 0 end,
        case when l.service_line = 'scaffolding' then (select count(*)::int from incidents x where x.site_id = l.site_id and x.kind in ('lti','first_aid') and x.occurred_at::date = current_date) else 0 end,
        'live'
      from lines l
      where l.service_line = 'scaffolding' or exists (select 1 from metrics_daily m where m.site_id = l.site_id and m.service_line = l.service_line)
      on conflict (site_id, day, service_line) do update set invoiced = excluded.invoiced, collected = excluded.collected, earned_value = excluded.earned_value, planned_value = excluded.planned_value,
        manhours = excluded.manhours, headcount = excluded.headcount, saudi_headcount = excluded.saudi_headcount, inspections = excluded.inspections, tags_green = excluded.tags_green,
        tags_yellow = excluded.tags_yellow, tags_red = excluded.tags_red, findings_open = excluded.findings_open, near_misses = excluded.near_misses, recordables = excluded.recordables, source = 'live'`);
    return r.rowCount ?? 0;
  });
}

// ── Daily site report ──

export async function dailyReport(s: Session, siteCode: string | undefined, date: string) {
  return withUser(s, (db) => buildDaily(db, siteCode, date));
}

async function buildDaily(db: Db, siteCode: string | undefined, date: string) {
  const sites = await rows<{ id: string; code: string; name: string; client: string; zone: string }>(db,
    "select si.id, si.code, si.name, cc.name client, si.zone from sites si join client_companies cc on cc.id = si.client_company_id where si.status = 'active' and ($1::text is null or si.code = $1) order by si.code", [siteCode ?? null]);
  const ids = sites.map((x) => x.id);
  const [crew, progress, inspections, ledger, incidents, findings, permits] = await Promise.all([
    rows<{ code: string; trade: string; c: number; saudi: number }>(db, "select si.code, w.trade, count(*)::int c, count(*) filter (where w.nationality = 'Saudi Arabia')::int saudi from workers w join sites si on si.id = w.current_site_id where w.status = 'active' and si.id = any($1) group by 1, 2 order by 1, 3 desc", [ids]),
    rows<{ code: string; project: string; area: string; area_name: string; service_line: string; qty: string; uom: string; value: string; stage: string | null; notes: string | null; by: string | null }>(db,
      `select si.code, p.ref project, pa.code area, pa.name area_name, pa.service_line, pe.qty, pa.uom, (pe.qty * pa.rate)::text value, pe.stage, pe.notes, pr.full_name "by"
       from progress_entries pe join project_areas pa on pa.id = pe.area_id join projects p on p.id = pe.project_id join sites si on si.id = p.site_id left join profiles pr on pr.id = pe.reported_by
       where pe.entry_date = $2 and si.id = any($1) order by si.code, pa.code`, [ids, date]),
    rows<{ code: string; tag_no: string; result: string; type: string; inspector: string | null; restrictions: string | null; at: string }>(db,
      `select si.code, sc.tag_no, i.result, i.type, pr.full_name inspector, i.restrictions, to_char(i.inspected_at at time zone 'Asia/Riyadh', 'HH24:MI') at
       from inspections i join scaffolds sc on sc.id = i.scaffold_id join sites si on si.id = sc.site_id left join profiles pr on pr.id = i.inspector_id
       where (i.inspected_at at time zone 'Asia/Riyadh')::date = $2 and si.id = any($1) order by i.inspected_at`, [ids, date]),
    rows<{ code: string; records: number; reads: number; musters: number }>(db,
      `select si.code, count(*)::int records, count(*) filter (where fe.kind = 'tag_read')::int reads, count(*) filter (where fe.kind = 'muster_start')::int musters
       from field_events fe join sites si on si.id = fe.site_id where (fe.recorded_at at time zone 'Asia/Riyadh')::date = $2 and si.id = any($1) group by 1`, [ids, date]),
    rows<{ code: string; kind: string; title: string }>(db, "select si.code, x.kind, x.title from incidents x join sites si on si.id = x.site_id where (x.occurred_at at time zone 'Asia/Riyadh')::date = $2 and si.id = any($1)", [ids, date]),
    rows<{ code: string; ref: string; title: string; severity: string; status: string }>(db, "select si.code, f.ref, f.title, f.severity, f.status from findings f join projects p on p.id = f.project_id join sites si on si.id = p.site_id where f.status not in ('closed','rejected') and si.id = any($1) order by f.severity desc", [ids]),
    rows<{ code: string; ref: string; kind: string; valid_to: string }>(db, "select si.code, pm.ref, pm.kind, to_char(pm.valid_to at time zone 'Asia/Riyadh', 'DD Mon HH24:MI') valid_to from permits pm join projects p on p.id = pm.project_id join sites si on si.id = p.site_id where pm.status = 'active' and si.id = any($1)", [ids]),
  ]);
  return { date, sites, crew, progress, inspections, ledger, incidents, findings, permits };
}

export type Daily = Awaited<ReturnType<typeof buildDaily>>;

export function dailyText(d: Daily) {
  const lines = [`RGS daily site report · ${d.date}`];
  for (const s of d.sites) {
    const crew = d.crew.filter((c) => c.code === s.code).reduce((a, c) => a + c.c, 0);
    const insp = d.inspections.filter((i) => i.code === s.code);
    const prog = d.progress.filter((p) => p.code === s.code);
    lines.push(`\n${s.code} · ${s.name}`, `Crew ${crew} · progress lines ${prog.length} · inspections ${insp.length} (${insp.filter((i) => i.result === "red").length} red)`);
    for (const p of prog.slice(0, 5)) lines.push(`- ${p.area} ${Number(p.qty)} ${p.uom}${p.stage ? ` at ${p.stage}` : ""}`);
    const inc = d.incidents.filter((i) => i.code === s.code);
    if (inc.length) lines.push(`Safety: ${inc.map((i) => `${i.kind} – ${i.title}`).join("; ")}`);
  }
  return lines.join("\n");
}

/** Send every schedule that is due now (called by the tick). Each send goes through the normal outbound channels. */
export async function runReportSchedules(force?: string) {
  const { sendMessage } = await import("./channels");
  const due = await withSystem((db) => rows<{ id: string; org_id: string; kind: string; cadence: string; site_code: string | null; channel: "email" | "whatsapp"; recipients: string[]; last_sent_at: string | null; owner_id: string }>(db,
    `select rs.*, si.code site_code from report_schedules rs left join sites si on si.id = rs.site_id where rs.enabled ${force ? "and rs.id = $1" : ""}`, force ? [force] : []));
  const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10); // KSA date
  const dow = new Date(today).getUTCDay(), dom = new Date(today).getUTCDate();
  let sent = 0;
  for (const r of due) {
    const isDue = force || ((r.cadence === "daily" || (r.cadence.startsWith("weekly:") && Number(r.cadence.split(":")[1]) === dow) || (r.cadence.startsWith("monthly:") && Number(r.cadence.split(":")[1]) === dom))
      && (!r.last_sent_at || r.last_sent_at.slice(0, 10) < today));
    if (!isDue) continue;
    const body = await withSystem(async (db) => {
      if (r.kind === "daily_site") return dailyText(await buildDaily(db, r.site_code ?? undefined, today));
      const t = await rows<{ earned: string; planned: string; invoiced: string; collected: string; near: number; insp: number }>(db,
        `select sum(earned_value) earned, sum(planned_value) planned, sum(invoiced) invoiced, sum(collected) collected, sum(near_misses)::int near, sum(inspections)::int insp
         from metrics_daily where org_id = $1 and day > current_date - $2::int`, [r.org_id, r.kind === "board_pack" ? 30 : 7]);
      const x = t[0];
      const spi = Number(x.planned) ? Number(x.earned) / Number(x.planned) : 1;
      return `${r.kind === "board_pack" ? "RGS board pack (last 30 days)" : "RGS weekly executive summary (last 7 days)"}\nEarned value SAR ${Math.round(Number(x.earned)).toLocaleString("en-US")} (SPI ${spi.toFixed(2)})\nInvoiced SAR ${Math.round(Number(x.invoiced)).toLocaleString("en-US")} · Collected SAR ${Math.round(Number(x.collected)).toLocaleString("en-US")}\nInspections ${x.insp} · Near misses reported ${x.near}\nFull dashboard: /ops/command`;
    });
    for (const to of r.recipients) await sendMessage({ orgId: r.org_id, profileId: r.owner_id, channel: r.channel, to, subject: r.kind === "daily_site" ? `Daily site report ${r.site_code ?? ""} ${today}` : r.kind === "board_pack" ? "Board pack" : "Weekly executive summary", body });
    await withSystem((db) => db.query("update report_schedules set last_sent_at = now() where id = $1", [r.id]));
    sent++;
  }
  return sent;
}
