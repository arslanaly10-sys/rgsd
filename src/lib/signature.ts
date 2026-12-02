import "server-only";
import type { Session } from "./auth";
import { one, rows, withUser } from "./db";

// ── CUI: corrosion under insulation ──
// Rule of thumb from industry guidance: carbon steel corrodes fastest under wet insulation between about −4 °C and 175 °C.
// Thresholds are starting values for RGS's inspection engineers to tune per client and system.
export const CUI = { bandLow: -4, bandHigh: 175, watch: 12, high: 20, sustainHours: 48 };
export type CuiRisk = "high" | "watch" | "ok";

export async function cuiOverview(s: Session, projectId?: string) {
  return withUser(s, async (db) => {
    const sensors = await rows<{ id: string; tag: string; location: string; line_service: string | null; project: string; project_id: string; area: string | null; site: string }>(db,
      `select cs.id, cs.tag, cs.location, cs.line_service, p.ref project, p.id project_id, pa.code area, si.code site from cui_sensors cs join projects p on p.id = cs.project_id join sites si on si.id = p.site_id
       left join project_areas pa on pa.id = cs.area_id where ($1::uuid is null or cs.project_id = $1) order by p.ref, cs.tag`, [projectId ?? null]);
    const readings = await rows<{ sensor_id: string; day: string; moisture: string; temp: string }>(db,
      `select sensor_id, (at at time zone 'Asia/Riyadh')::date::text as day, avg(moisture_pct)::numeric(5,1)::text moisture, avg(temp_c)::numeric(6,1)::text temp
       from cui_readings where sensor_id = any($1) and at > now() - interval '14 days' group by 1, 2 order by 2`, [sensors.map((x) => x.id)]);
    const last48 = await rows<{ sensor_id: string; min_moisture: string; avg_temp: string }>(db,
      `select sensor_id, min(moisture_pct)::text min_moisture, avg(temp_c)::text avg_temp from cui_readings where sensor_id = any($1) and at > now() - interval '${CUI.sustainHours} hours' group by 1`, [sensors.map((x) => x.id)]);
    return sensors.map((x) => {
      const series = readings.filter((r) => r.sensor_id === x.id).map((r) => ({ day: r.day, moisture: Number(r.moisture), temp: Number(r.temp) }));
      const w = last48.find((r) => r.sensor_id === x.id);
      const inBand = w ? Number(w.avg_temp) >= CUI.bandLow && Number(w.avg_temp) <= CUI.bandHigh : false;
      const m = w ? Number(w.min_moisture) : 0; // sustained = even the lowest reading in 48 h is above the threshold
      const risk: CuiRisk = inBand && m >= CUI.high ? "high" : inBand && m >= CUI.watch ? "watch" : "ok";
      const now = series.at(-1);
      return { ...x, series, risk, moisture: now?.moisture ?? null, temp: now?.temp ?? null };
    });
  });
}

// ── Shutdown / turnaround war room ──
export async function warRoom(s: Session, siteCode: string) {
  return withUser(s, async (db) => {
    const site = await one<{ id: string; code: string; name: string }>(db, "select id, code, name from sites where code = $1", [siteCode]);
    if (!site) return null;
    const byStatus = await rows<{ status: string; n: number }>(db, "select status, count(*)::int n from scaffolds where site_id = $1 group by 1", [site.id]);
    const units = await rows<{ unit: string; erecting: number; green: number; yellow: number; red: number; dismantled: number }>(db,
      `select coalesce(nullif(split_part(location_desc, ',', 1), ''), 'Unassigned') unit,
         count(*) filter (where status = 'erecting')::int erecting, count(*) filter (where status = 'green')::int green, count(*) filter (where status = 'yellow')::int yellow,
         count(*) filter (where status = 'red')::int red, count(*) filter (where status = 'dismantled')::int dismantled
       from scaffolds where site_id = $1 group by 1 order by 1`, [site.id]);
    const handovers = await rows<{ day: string; n: number }>(db,
      `select (i.inspected_at at time zone 'Asia/Riyadh')::date::text as day, count(distinct i.scaffold_id)::int n from inspections i join scaffolds sc on sc.id = i.scaffold_id
       where sc.site_id = $1 and i.result in ('green','yellow') and i.inspected_at > now() - interval '14 days' group by 1 order by 1`, [site.id]);
    const delays = await rows<{ cause: string; hours: string; n: number }>(db,
      `select l.cause, coalesce(sum(l.hours), 0)::text hours, count(*)::int n from diary_lines l join site_diaries d on d.id = l.diary_id join projects p on p.id = d.project_id
       where p.site_id = $1 and l.section = 'delays' and d.day > current_date - 14 group by 1 order by 2 desc`, [site.id]);
    const due = await rows<{ tag_no: string; location_desc: string | null; next_inspection_due: string }>(db,
      "select tag_no, location_desc, next_inspection_due::text from scaffolds where site_id = $1 and status in ('green','yellow') and next_inspection_due <= current_date + 2 order by next_inspection_due, tag_no", [site.id]);
    const reds = await rows<{ tag_no: string; location_desc: string | null; restrictions: string | null }>(db, "select tag_no, location_desc, restrictions from scaffolds where site_id = $1 and status = 'red' order by tag_no", [site.id]);
    const sites = await rows<{ code: string; name: string; n: number }>(db, "select si.code, si.name, count(sc.*)::int n from sites si join scaffolds sc on sc.site_id = si.id group by 1, 2 order by 1");
    return { site, byStatus, units, handovers, delays, due, reds, sites };
  });
}

// ── Material tracking: purchase → yard → dispatch → signed delivery ──
export const STAGES = [["ordered", "Ordered (Oracle PO)", "طُلبت"], ["received_yard", "Received at yard", "استُلمت في الساحة"], ["dispatched", "Dispatched", "أُرسلت"], ["delivered", "Delivered and signed", "سُلّمت ووُقّعت"]] as const;
export async function shipments(s: Session) {
  return withUser(s, (db) => rows<{ id: string; ref: string; po_no: string | null; supplier: string | null; item: string; qty: string; uom: string | null; stage: string; ordered_at: string | null; received_at: string | null; dispatched_at: string | null; delivered_at: string | null; eta: string | null; vehicle: string | null; signed_by_name: string | null; signed_via: string | null; site: string | null; project: string | null }>(db,
    `select ms.id, ms.ref, ms.po_no, ms.supplier, ms.item, ms.qty, ms.uom, ms.stage, ms.ordered_at::text, ms.received_at, ms.dispatched_at, ms.delivered_at, ms.eta::text, ms.vehicle, ms.signed_by_name, ms.signed_via, si.code site, p.ref project
     from material_shipments ms left join sites si on si.id = ms.site_id left join projects p on p.id = ms.project_id order by (ms.stage = 'delivered'), ms.eta nulls last, ms.ref`));
}
export async function advanceShipment(s: Session, ref: string, x: { name?: string; via?: string }) {
  if (!s.isStaff) throw new Error("RGS logistics updates shipments.");
  return withUser(s, async (db) => {
    const m = await one<{ id: string; stage: string }>(db, "select id, stage from material_shipments where ref = $1", [ref]);
    if (!m) throw new Error("Shipment not found.");
    const order = STAGES.map((x) => x[0]) as string[];
    const next = order[order.indexOf(m.stage) + 1];
    if (!next) throw new Error("Already delivered.");
    if (next === "delivered" && (x.name?.trim().length ?? 0) < 3) throw new Error("Type the name of the person who received it on site.");
    const col = { received_yard: "received_at", dispatched: "dispatched_at", delivered: "delivered_at" }[next as "delivered"];
    await db.query(`update material_shipments set stage = $2, ${col} = now(), signed_by_name = coalesce($3, signed_by_name), signed_via = coalesce($4, signed_via) where id = $1`,
      [m.id, next, next === "delivered" ? x.name!.trim() : null, next === "delivered" ? x.via || "handheld" : null]);
    return next;
  });
}

// ── Competency wallet at the gate ──
const OFFSHORE = ["opito_bosiet", "h2s", "aramco_id"];
const HEIGHT_TRADES = ["scaffolder", "advanced_scaffolder", "scaffold_supervisor", "scaffold_inspector", "rigger", "insulator", "insulation_foreman", "waterproofing_applicator", "waterproofing_foreman"];
export const CERT_LABEL: Record<string, string> = { opito_bosiet: "OPITO BOSIET", h2s: "H2S", aramco_id: "Aramco ID", aramco_scaffold_card: "Aramco scaffold card", working_at_height: "Working at height", first_aid: "First aid", cisrs: "CISRS", citb: "CITB", tuv_scaffold: "TÜV scaffold", rigging: "Rigging", driving_licence: "Driving licence" };

export async function gateCheck(s: Session, siteCode: string, badge: string, reader = "nfc") {
  if (!s.isStaff) throw new Error("Gate checks run on RGS devices.");
  return withUser(s, async (db) => {
    const site = await one<{ id: string; org_id: string; type: string; client: string }>(db, "select si.id, si.org_id, si.type, cc.name client from sites si join client_companies cc on cc.id = si.client_company_id where si.code = $1", [siteCode]);
    if (!site) throw new Error("Choose the site.");
    const b = badge.trim().toUpperCase();
    const w = await one<{ id: string; full_name: string; employee_no: string; trade: string; nationality: string | null; status: string; badge_uid: string | null; iqama_expiry: string | null }>(db,
      "select id, full_name, employee_no, trade, nationality, status, badge_uid, iqama_expiry::text from workers where upper(badge_uid) = $1 or upper(employee_no) = $1", [b]);
    const reasons: string[] = [];
    let certs: { kind: string; expires_on: string | null; verified: boolean }[] = [];
    if (!w) reasons.push("Badge not registered to any RGS worker");
    else {
      if (w.status !== "active") reasons.push(`Worker status: ${w.status}`);
      if (w.iqama_expiry && w.iqama_expiry < new Date().toISOString().slice(0, 10)) reasons.push("Iqama expired");
      certs = await rows<{ kind: string; expires_on: string | null; verified: boolean }>(db, "select kind, expires_on::text, verified from certifications where worker_id = $1", [w.id]);
      const required = [...(site.type === "offshore" ? OFFSHORE : []), ...(HEIGHT_TRADES.includes(w.trade) ? ["working_at_height"] : []), ...(/Aramco/.test(site.client) && /scaffold/.test(w.trade) ? ["aramco_scaffold_card"] : [])];
      const today = new Date().toISOString().slice(0, 10);
      for (const k of [...new Set(required)]) {
        const c = certs.filter((x) => x.kind === k).sort((a, z) => String(z.expires_on).localeCompare(String(a.expires_on)))[0];
        if (!c) reasons.push(`No ${CERT_LABEL[k] ?? k}`);
        else if (c.expires_on && c.expires_on < today) reasons.push(`${CERT_LABEL[k] ?? k} expired ${c.expires_on}`);
        else if (!c.verified) reasons.push(`${CERT_LABEL[k] ?? k} not verified`);
      }
    }
    const result = reasons.length ? "denied" : "allowed";
    await db.query("insert into gate_checks (org_id, site_id, worker_id, badge, result, reasons, reader, checked_by) values ($1,$2,$3,$4,$5,$6,$7,$8)", [site.org_id, site.id, w?.id ?? null, b, result, reasons, reader, s.id]);
    return { result, reasons, worker: w, certs };
  });
}
export async function recentGate(s: Session) {
  return withUser(s, (db) => rows<{ checked_at: string; site: string; badge: string; name: string | null; result: string; reasons: string[] }>(db,
    "select g.checked_at, si.code site, g.badge, w.full_name name, g.result, g.reasons from gate_checks g join sites si on si.id = g.site_id left join workers w on w.id = g.worker_id order by g.checked_at desc limit 15"));
}

// ── Handover dossier ──
export async function dossier(s: Session, projectId: string) {
  return withUser(s, async (db) => {
    const p = await one<{ id: string; ref: string; name: string; client: string; site: string; site_name: string; po_number: string | null; contract_value: string; start_date: string | null; end_date: string | null; service_lines: string[] }>(db,
      "select p.id, p.ref, p.name, cc.name client, si.code site, si.name site_name, p.po_number, p.contract_value, p.start_date::text, p.end_date::text, p.service_lines from projects p join client_companies cc on cc.id = p.client_company_id join sites si on si.id = p.site_id where p.id = $1", [projectId]);
    if (!p) return null;
    const [areas, signoffs, inspections, diaries, files, findings, warranties] = await Promise.all([
      rows<{ code: string; name: string; service_line: string; uom: string; boq_qty: string; installed_qty: string; approved_qty: string; stage_pct: string; status: string }>(db, "select code, name, service_line, uom, boq_qty, installed_qty, approved_qty, stage_pct, status from project_areas where project_id = $1 order by sort, code", [projectId]),
      rows<{ title: string; kind: string; status: string; decided_at: string | null }>(db, "select title, kind, status, decided_at::date::text decided_at from signoffs where project_id = $1 order by requested_at", [projectId]),
      rows<{ n: number; green: number; last: string | null }>(db, "select count(*)::int n, count(*) filter (where i.result = 'green')::int green, max(i.inspected_at)::date::text last from inspections i join scaffolds sc on sc.id = i.scaffold_id join projects p on p.site_id = sc.site_id where p.id = $1", [projectId]),
      rows<{ total: number; approved: number; disputed: number; hours: string | null }>(db, "select count(*)::int total, count(*) filter (where d.status = 'approved')::int approved, count(*) filter (where d.status = 'disputed')::int disputed, (select sum(hours) from diary_lines l join site_diaries d2 on d2.id = l.diary_id where d2.project_id = $1 and l.section = 'manpower')::text hours from site_diaries d where d.project_id = $1", [projectId]),
      rows<{ id: string; category: string; title: string; record_date: string | null }>(db, "select id, category, title, record_date::text from project_files where project_id = $1 and visible_to_client order by category, record_date", [projectId]),
      rows<{ ref: string; title: string; status: string }>(db, "select ref, title, status from findings where project_id = $1 order by ref", [projectId]),
      rows<{ ref: string; system: string; coverage: string; years: number }>(db, "select ref, system, coverage, years from warranties where project_id = $1 order by ref", [projectId]),
    ]);
    return { p, areas, signoffs, inspections: inspections[0], diaries: diaries[0], files, findings, warranties };
  });
}
