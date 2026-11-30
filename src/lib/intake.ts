import "server-only";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import type { Session } from "./auth";
import { one, rows, withUser, type Db } from "./db";
import { logProgress } from "./projects";
import { STAGES, type ServiceLine } from "./service-lines";
import { putFile, sniffMime } from "./storage";

/*
 * Stage 1 daily intake: RGS's own spreadsheets, as they are today, become the customer's live view.
 * One file per kind (timesheet, work done, materials, delivery notes), CSV or Excel, any column order.
 * Each row names its project (project no., job no. or PO), so one file can cover many projects and customers.
 */

export const CATEGORIES = {
  contract: ["Contract", "العقد"], terms: ["Terms and conditions", "الشروط والأحكام"], purchase_order: ["Purchase order", "أمر الشراء"], planning: ["Planning", "التخطيط"],
  timesheet: ["Timesheets", "سجلات الدوام"], manpower: ["Manpower", "القوى العاملة"], work_done: ["Work done", "الأعمال المنجزة"], materials: ["Materials on site", "المواد في الموقع"],
  delivery_note: ["Delivery notes", "إشعارات التسليم"], invoice: ["Invoices", "الفواتير"], signoff: ["Signed-off work", "الأعمال المعتمدة"], handover_certificate: ["Handover certificates", "شهادات التسليم"], other: ["Other", "أخرى"],
} as const;
export type Category = keyof typeof CATEGORIES;
export const FOLDER_GROUPS: { key: string; en: string; ar: string; cats: Category[] }[] = [
  { key: "contract", en: "Contract", ar: "العقد", cats: ["contract", "terms", "purchase_order", "planning"] },
  { key: "daily", en: "Daily site records", ar: "سجلات الموقع اليومية", cats: ["timesheet", "manpower", "work_done", "materials"] },
  { key: "money", en: "Delivery notes and invoices", ar: "إشعارات التسليم والفواتير", cats: ["delivery_note", "invoice"] },
  { key: "handover", en: "Handover and sign-offs", ar: "التسليم والاعتمادات", cats: ["signoff", "handover_certificate", "other"] },
];
// Categories whose arrival the customer is told about.
const NOTIFY: Partial<Record<Category, [string, string]>> = {
  invoice: ["New invoice", "فاتورة جديدة"], delivery_note: ["New delivery note", "إشعار تسليم جديد"], handover_certificate: ["Handover certificate issued", "صدرت شهادة التسليم"],
  signoff: ["Signed-off work record", "سجل أعمال معتمدة"], contract: ["Contract document shared", "تمت مشاركة مستند العقد"], timesheet: ["Timesheets updated", "تم تحديث سجلات الدوام"],
};

type Kind = "timesheet" | "work_done" | "materials" | "delivery";
const ALIASES: Record<string, string[]> = {
  project: ["project", "project no", "project ref", "project number", "job", "job no", "job number", "po", "po no", "po number"],
  date: ["date", "day", "work date", "delivery date"],
  emp: ["employee no", "emp no", "employee", "badge", "staff no", "iqama"], name: ["name", "employee name", "worker"], trade: ["trade", "role", "designation"], hours: ["hours", "hrs", "total hours"],
  area: ["area", "area code", "location"], qty: ["qty", "quantity", "installed", "done"], stage: ["stage", "activity"], notes: ["notes", "remarks", "comment"],
  item: ["item", "material", "description", "component"], uom: ["uom", "unit"], status: ["status", "condition"],
  dn: ["dn", "dn no", "delivery note", "delivery note no", "dn number"], dir: ["direction", "in/out", "type"],
};
const norm = (h: string) => h.toLowerCase().replace(/[._#:]/g, " ").replace(/\s+/g, " ").trim();

function csv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const sep = (text.split("\n")[0].match(/;/g)?.length ?? 0) > (text.split("\n")[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); out.push(row); row = []; cell = ""; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter((r) => r.some((x) => x.trim()));
}

async function table(buf: Buffer, name: string): Promise<string[][]> {
  if (/\.xlsx$/i.test(name)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    const out: string[][] = [];
    ws?.eachRow((r) => {
      const vals = (r.values as unknown[]).slice(1).map((v) => {
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        if (v && typeof v === "object" && "result" in (v as object)) return String((v as { result: unknown }).result ?? "");
        if (v && typeof v === "object" && "text" in (v as object)) return String((v as { text: unknown }).text ?? "");
        return v == null ? "" : String(v);
      });
      out.push(vals);
    });
    return out.filter((r) => r.some((x) => x.trim()));
  }
  return csv(buf.toString("utf8").replace(/^﻿/, ""));
}

function columns(header: string[]) {
  const idx: Record<string, number> = {};
  header.forEach((h, i) => { const n = norm(h); for (const [k, al] of Object.entries(ALIASES)) if (idx[k] === undefined && al.includes(n)) idx[k] = i; });
  return idx;
}
const kindOf = (c: Record<string, number>): Kind | null => (c.hours !== undefined ? "timesheet" : c.dn !== undefined ? "delivery" : c.area !== undefined ? "work_done" : c.item !== undefined ? "materials" : null);

function day(v: string): string | null {
  const t = v.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); // dd/mm/yyyy as used in KSA
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  if (/^\d{5}$/.test(t)) return new Date(Date.UTC(1899, 11, 30) + Number(t) * 864e5).toISOString().slice(0, 10); // Excel serial
  return null;
}

type Proj = { id: string; ref: string; client_company_id: string; org_id: string; name: string };
async function projectIndex(db: Db) {
  const list = await rows<Proj & { po: string | null; job: string | null }>(db, "select p.id, p.ref, p.client_company_id, p.org_id, p.name, p.po_number po, j.ref job from projects p left join jobs j on j.id = p.job_id");
  const m = new Map<string, Proj>();
  for (const p of list) for (const k of [p.ref, p.po, p.job]) if (k) m.set(k.trim().toUpperCase(), p);
  return m;
}

export type IntakeResult = { batchId: string; fileName: string; kind: string; rows: number; accepted: number; rejected: number; projects: string[]; log: { row: number; status: "ok" | "rejected"; message: string; project?: string }[] };

/** Read one daily file and apply every row it can; every rejected row says why. */
export async function intakeDailyFile(s: Session, file: { name: string; data: Buffer; mime: string }): Promise<IntakeResult> {
  const grid = await table(file.data, file.name);
  const c = columns(grid[0] ?? []);
  const kind = kindOf(c);
  const log: IntakeResult["log"] = [];
  const touched = new Map<string, { p: Proj; last: string }>();
  const batchId = randomUUID();
  if (!kind || c.project === undefined || c.date === undefined) {
    const missing = [c.project === undefined && "a project / job / PO column", c.date === undefined && "a date column", !kind && "a column that says what the file is (Hours, Area, Item or DN)"].filter(Boolean).join(", ");
    await withUser(s, (db) => db.query("insert into intake_batches (id, org_id, file_name, kind, status, rows, rejected, log, uploaded_by) values ($1,$2,$3,'unknown','failed',$4,$4,$5,$6)",
      [batchId, s.orgId, file.name, Math.max(0, grid.length - 1), JSON.stringify([{ row: 1, status: "rejected", message: `Header row needs ${missing}.` }]), s.id]));
    return { batchId, fileName: file.name, kind: "unknown", rows: Math.max(0, grid.length - 1), accepted: 0, rejected: Math.max(0, grid.length - 1), projects: [], log: [{ row: 1, status: "rejected", message: `Header row needs ${missing}.` }] };
  }
  const projects = await withUser(s, projectIndex);
  const areas = kind === "work_done" ? await withUser(s, (db) => rows<{ id: string; project_id: string; code: string; service_line: ServiceLine; stage: string }>(db, "select id, project_id, code, service_line, stage from project_areas")) : [];
  await withUser(s, (db) => db.query("insert into intake_batches (id, org_id, file_name, kind, status, uploaded_by) values ($1,$2,$3,$4,'processed',$5)", [batchId, s.orgId, file.name, kind, s.id]));
  const get = (r: string[], k: string) => (c[k] === undefined ? "" : String(r[c[k]] ?? "").trim());

  for (let i = 1; i < grid.length; i++) {
    const r = grid[i], rowNo = i + 1;
    const ref = get(r, "project").toUpperCase();
    const p = projects.get(ref);
    const d = day(get(r, "date"));
    if (!p) { log.push({ row: rowNo, status: "rejected", message: ref ? `No project with number, job or PO "${ref}".` : "No project number." }); continue; }
    if (!d) { log.push({ row: rowNo, status: "rejected", message: `Date "${get(r, "date")}" not understood (use YYYY-MM-DD or DD/MM/YYYY).`, project: p.ref }); continue; }
    try {
      if (kind === "work_done") {
        const a = areas.find((x) => x.project_id === p.id && x.code.toUpperCase() === get(r, "area").toUpperCase());
        if (!a) throw new Error(`Area "${get(r, "area")}" is not in ${p.ref}.`);
        const qty = Number(get(r, "qty").replace(/,/g, ""));
        if (!(qty > 0)) throw new Error("Quantity must be a positive number.");
        const wanted = get(r, "stage").toLowerCase().replace(/\s+/g, "_");
        const stage = STAGES[a.service_line].find((x) => x.key === wanted || x.en?.toLowerCase().replace(/\s+/g, "_") === wanted)?.key ?? (wanted === "complete" ? "complete" : a.stage === "not_started" ? STAGES[a.service_line][0].key : a.stage);
        await logProgress(s, { areaId: a.id, qty, stage, partial: 0.5, notes: [get(r, "notes"), `Daily file ${file.name}, ${d}`].filter(Boolean).join(" · ") });
        log.push({ row: rowNo, status: "ok", message: `${a.code}: +${qty}`, project: p.ref });
      } else {
        const rec = kind === "timesheet"
          ? { ref: get(r, "emp") || get(r, "name"), name: get(r, "name") || null, trade: get(r, "trade") || null, qty: null, uom: null, hours: Number(get(r, "hours")) || 0, status: null }
          : kind === "materials"
            ? { ref: get(r, "item"), name: get(r, "item"), trade: null, qty: Number(get(r, "qty").replace(/,/g, "")) || 0, uom: get(r, "uom") || null, hours: null, status: (get(r, "status") || "on site").toLowerCase().replace(/\s+/g, "_") }
            : { ref: `${get(r, "dn")} · ${get(r, "item")}`, name: get(r, "item"), trade: get(r, "dn"), qty: Number(get(r, "qty").replace(/,/g, "")) || 0, uom: get(r, "uom") || null, hours: null, status: /out|return|collect/i.test(get(r, "dir")) ? "out" : "in" };
        if (!rec.ref) throw new Error(kind === "timesheet" ? "No employee number or name." : "No item.");
        if (kind === "timesheet" && !(rec.hours! > 0 && rec.hours! <= 24)) throw new Error("Hours must be between 0 and 24.");
        await withUser(s, (db) => db.query(
          `insert into site_daily (org_id, client_company_id, project_id, day, kind, ref, name, trade, qty, uom, hours, status, batch_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           on conflict (project_id, day, kind, ref) do update set name = excluded.name, trade = excluded.trade, qty = excluded.qty, uom = excluded.uom, hours = excluded.hours, status = excluded.status, batch_id = excluded.batch_id`,
          [p.org_id, p.client_company_id, p.id, d, kind, rec.ref.slice(0, 200), rec.name, rec.trade, rec.qty, rec.uom, rec.hours, rec.status, batchId]));
        log.push({ row: rowNo, status: "ok", message: kind === "timesheet" ? `${rec.name ?? rec.ref} ${rec.hours} h` : `${rec.name} ${rec.qty} ${rec.uom ?? ""}`.trim(), project: p.ref });
      }
      const t = touched.get(p.id);
      if (!t || d > t.last) touched.set(p.id, { p, last: d });
    } catch (e) { log.push({ row: rowNo, status: "rejected", message: (e as Error).message, project: p.ref }); }
  }

  // File the original under each project it touched, in the customer's folder, and tell the customer.
  const cat: Category = kind === "timesheet" ? "timesheet" : kind === "work_done" ? "work_done" : kind === "materials" ? "materials" : "delivery_note";
  const key = `${s.orgId}/intake/${batchId}/${file.name.replace(/[^\w.-]+/g, "_")}`;
  if (touched.size) await putFile(key, file.data, file.mime || "application/octet-stream");
  for (const { p, last } of touched.values()) {
    await withUser(s, async (db) => {
      await db.query("insert into project_files (org_id, client_company_id, project_id, category, title, storage_path, mime, size_bytes, record_date, source, batch_id, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'intake',$10,$11)",
        [p.org_id, p.client_company_id, p.id, cat, `${CATEGORIES[cat][0]} · ${file.name}`, key, file.mime || null, file.data.length, last, batchId, s.id]);
      await notifyClient(db, p, cat, `${CATEGORIES[cat][0]} · ${last}`);
    });
  }
  const accepted = log.filter((l) => l.status === "ok").length, rejected = log.length - accepted;
  await withUser(s, (db) => db.query("update intake_batches set status = $2, rows = $3, accepted = $4, rejected = $5, log = $6 where id = $1",
    [batchId, rejected === 0 ? "processed" : accepted ? "partial" : "failed", log.length, accepted, rejected, JSON.stringify(log)]));
  return { batchId, fileName: file.name, kind, rows: log.length, accepted, rejected, projects: [...touched.values()].map((t) => t.p.ref), log };
}

async function notifyClient(db: Db, p: Proj, cat: Category, what: string) {
  const n = NOTIFY[cat];
  if (!n) return;
  await db.query("insert into notifications (org_id, client_company_id, kind, title, title_ar, link) values ($1,$2,'shared_file',$3,$4,$5)",
    [p.org_id, p.client_company_id, `${n[0]} for ${p.ref}: ${what}`, `${n[1]} - ${p.ref}`, `/client/projects/${p.id}?tab=folder`]);
}

/** Put one document (contract, invoice, handover certificate…) in a project's shared folder. */
export async function shareDocument(s: Session, x: { projectId: string; category: Category; title: string; file: { name: string; data: Buffer; mime: string }; visible: boolean; recordDate?: string }) {
  // Content decides the type, not the name: PDFs and images by magic bytes, Word/Excel as ZIP containers, CSV as plain text.
  const office = /^application\/vnd\.openxmlformats-officedocument\.(spreadsheetml\.sheet|wordprocessingml\.document)$/;
  const mime = sniffMime(x.file.data, x.file.mime)
    ?? (office.test(x.file.mime) && x.file.data.subarray(0, 2).toString() === "PK" ? x.file.mime : null)
    ?? (/\.csv$/i.test(x.file.name) && !x.file.data.includes(0) ? "text/csv" : null);
  if (!mime) throw new Error("Share PDF, Word, Excel, CSV or image files.");
  if (x.file.data.length > 20 * 1024 * 1024) throw new Error("Files up to 20 MB.");
  return withUser(s, async (db) => {
    const p = await one<Proj>(db, "select id, ref, client_company_id, org_id, name from projects where id = $1", [x.projectId]);
    if (!p) throw new Error("Project not found.");
    const key = `${p.org_id}/projects/${p.id}/files/${randomUUID()}-${x.file.name.replace(/[^\w.-]+/g, "_")}`;
    await putFile(key, x.file.data, mime);
    await db.query("insert into project_files (org_id, client_company_id, project_id, category, title, storage_path, mime, size_bytes, record_date, visible_to_client, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [p.org_id, p.client_company_id, p.id, x.category, x.title.slice(0, 200), key, mime, x.file.data.length, x.recordDate || null, x.visible, s.id]);
    if (x.visible) await notifyClient(db, p, x.category, x.title);
    return p;
  });
}

export async function projectFolder(s: Session, projectId: string) {
  return withUser(s, async (db) => ({
    files: await rows<{ id: string; category: Category; title: string; mime: string | null; size_bytes: string | null; record_date: string | null; source: string; visible_to_client: boolean; created_at: string; by: string | null }>(db,
      "select f.id, f.category, f.title, f.mime, f.size_bytes, f.record_date::text, f.source, f.visible_to_client, f.created_at, p.full_name by from project_files f left join profiles p on p.id = f.uploaded_by where f.project_id = $1 order by coalesce(f.record_date, f.created_at::date) desc, f.created_at desc", [projectId]),
    days: await rows<{ day: string; people: number; hours: string | null; materials: number; deliveries: number }>(db,
      `select day::text, count(*) filter (where kind = 'timesheet')::int people, sum(hours) filter (where kind = 'timesheet')::text hours,
         count(*) filter (where kind = 'materials')::int materials, count(*) filter (where kind = 'delivery')::int deliveries
       from site_daily where project_id = $1 group by day order by day desc limit 14`, [projectId]),
    latest: await rows<{ kind: string; ref: string; name: string | null; trade: string | null; qty: string | null; uom: string | null; hours: string | null; status: string | null; day: string }>(db,
      `select kind, ref, name, trade, qty::text, uom, hours::text, status, day::text from site_daily where project_id = $1 and day = (select max(day) from site_daily where project_id = $1) order by kind, ref`, [projectId]),
  }));
}
