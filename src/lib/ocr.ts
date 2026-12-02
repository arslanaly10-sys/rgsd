import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Session } from "./auth";
import { one, rows, withUser } from "./db";
import { aiMode, provider } from "./ai/provider";
import type { ContentBlock } from "./ai/types";
import { putFile, roughPdfText, sniffMime } from "./storage";

/*
 * OCR for site paper. AI reads the form into fields and rows with a confidence for each; anything below the threshold
 * is highlighted for a person to check before it touches a project. Nothing is applied without that review.
 */
export const THRESHOLD = 0.85;
const Cell = z.object({ value: z.string(), confidence: z.number().min(0).max(1) });
const Read = z.object({
  kind: z.enum(["timesheet", "delivery_note", "permit", "inspection_form", "unknown"]),
  header: z.object({ project_ref: Cell.optional(), date: Cell.optional(), document_no: Cell.optional(), signed_by: Cell.optional() }),
  rows: z.array(z.object({ cells: z.record(z.string(), Cell) })).max(60),
  quality: z.enum(["good", "poor", "unusable"]),
});
export type OcrRead = z.infer<typeof Read>;

const SYSTEM = `You read Saudi construction site paperwork (RGS scaffolding, insulation, waterproofing, fireproofing). Forms may be in English, Arabic or both, handwritten or printed.
Return the document kind, header fields and one row per line of the table. For each value give your confidence 0-1; be honest: smudged, crossed-out or ambiguous values get low confidence.
Timesheet rows: employee_no, name, trade, hours. Delivery note rows: item, qty, uom (header document_no = DN number). Permit: one row with permit_no, kind, valid_from, valid_to.
Dates as YYYY-MM-DD. Project refs look like PRJ-26-004 or a PO/job number. Never invent a value: leave it out instead.`;

/** Mock mode cannot see images. It reads text embedded in a PDF if there is any, else returns a clearly labelled sample. */
function mockRead(name: string, text: string): OcrRead {
  const ref = text.match(/PRJ-\d{2}-\d{3}/)?.[0] ?? name.match(/PRJ-\d{2}-\d{3}/i)?.[0]?.toUpperCase();
  const date = text.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  if (/deliver|dn/i.test(name + text)) return { kind: "delivery_note", quality: "good",
    header: { project_ref: { value: ref ?? "", confidence: ref ? 0.95 : 0.2 }, date: { value: date, confidence: 0.92 }, document_no: { value: "DN-26-1207", confidence: 0.9 } },
    rows: [{ cells: { item: { value: "Tube 6 m", confidence: 0.97 }, qty: { value: "60", confidence: 0.93 }, uom: { value: "each", confidence: 0.95 } } },
      { cells: { item: { value: "Swivel coupler", confidence: 0.9 }, qty: { value: "18O", confidence: 0.55 }, uom: { value: "each", confidence: 0.94 } } }] };
  return { kind: "timesheet", quality: "good",
    header: { project_ref: { value: ref ?? "", confidence: ref ? 0.95 : 0.2 }, date: { value: date, confidence: 0.9 }, signed_by: { value: "Client supervisor (signature)", confidence: 0.7 } },
    rows: [
      { cells: { employee_no: { value: "RGS-2007", confidence: 0.96 }, name: { value: "Ramon Cruz", confidence: 0.93 }, trade: { value: "Insulator", confidence: 0.9 }, hours: { value: "10", confidence: 0.94 } } },
      { cells: { employee_no: { value: "RGS-2008", confidence: 0.95 }, name: { value: "Naveen Kumar", confidence: 0.91 }, trade: { value: "Insulator", confidence: 0.9 }, hours: { value: "1O", confidence: 0.52 } } },
      { cells: { employee_no: { value: "RGS-20?1", confidence: 0.41 }, name: { value: "Abdullah Al-Harbi", confidence: 0.8 }, trade: { value: "Foreman", confidence: 0.88 }, hours: { value: "9", confidence: 0.9 } } },
    ] };
}

const lowCount = (r: OcrRead) => [...Object.values(r.header), ...r.rows.flatMap((x) => Object.values(x.cells))].filter((c) => c && c.confidence < THRESHOLD).length;

export async function readDocument(s: Session, file: { name: string; data: Buffer; mime: string }) {
  const mime = sniffMime(file.data, file.mime);
  if (!mime || !(mime === "application/pdf" || mime.startsWith("image/"))) throw new Error("Upload a photo (JPG, PNG, WebP) or a PDF scan.");
  if (file.data.length > 12 * 1024 * 1024) throw new Error("Files up to 12 MB.");
  let read: OcrRead, model = "mock-ocr-1";
  const mode = aiMode();
  if (mode === "mock") read = mockRead(file.name, mime === "application/pdf" ? roughPdfText(file.data) : "");
  else {
    const doc: ContentBlock = mime === "application/pdf" ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: file.data.toString("base64") } }
      : { type: "image", source: { type: "base64", media_type: mime as "image/png", data: file.data.toString("base64") } };
    const res = await provider().complete({ model: "smart", system: SYSTEM, maxTokens: 4000, messages: [{ role: "user", content: [doc, { type: "text", text: "Read this site document." }] }],
      tools: [{ name: "record_document", description: "Record what the document says", input_schema: z.toJSONSchema(Read) as Record<string, unknown> }], toolChoice: { type: "tool", name: "record_document" } });
    const use = res.content.find((b) => b.type === "tool_use");
    const parsed = Read.safeParse(use && "input" in use ? use.input : {});
    if (!parsed.success) throw new Error("The AI could not read this document; try a sharper photo.");
    read = parsed.data; model = res.model;
  }
  return withUser(s, async (db) => {
    const ref = read.header.project_ref?.value?.trim().toUpperCase();
    const p = ref ? await one<{ id: string }>(db, "select p.id from projects p left join jobs j on j.id = p.job_id where upper(p.ref) = $1 or upper(p.po_number) = $1 or upper(j.ref) = $1", [ref]) : null;
    const key = `${s.orgId}/ocr/${randomUUID()}.${mime.split("/")[1].replace("jpeg", "jpg")}`;
    await putFile(key, file.data, mime);
    const r = await one<{ id: string }>(db, "insert into ocr_documents (org_id, project_id, kind, file_name, storage_path, mime, extracted, low_confidence, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id",
      [s.orgId, p?.id ?? null, read.kind, file.name.slice(0, 200), key, mime, JSON.stringify({ ...read, model, mode }), lowCount(read), s.id]);
    return { id: r!.id, kind: read.kind, low: lowCount(read), mode };
  });
}

/** Apply a reviewed document: the reviewer's corrected values replace the AI's; rows become site records with source 'ocr'. */
export async function applyDocument(s: Session, id: string, x: { projectId: string; date: string; docNo?: string; rows: Record<string, string>[] }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) throw new Error("Check the date (YYYY-MM-DD).");
  return withUser(s, async (db) => {
    const d = await one<{ kind: string; status: string; storage_path: string; mime: string; file_name: string }>(db, "select kind, status, storage_path, mime, file_name from ocr_documents where id = $1", [id]);
    if (!d || d.status !== "needs_review") throw new Error("This document has already been handled.");
    const p = await one<{ id: string; org_id: string; client_company_id: string; ref: string }>(db, "select id, org_id, client_company_id, ref from projects where id = $1", [x.projectId]);
    if (!p) throw new Error("Choose the project.");
    let n = 0;
    for (const r of x.rows) {
      if (d.kind === "timesheet") {
        const hours = Number(r.hours);
        if (!r.employee_no && !r.name) continue;
        if (!(hours > 0 && hours <= 24)) throw new Error(`Hours "${r.hours}" for ${r.name || r.employee_no} must be a number between 0 and 24.`);
        await db.query(`insert into site_daily (org_id, client_company_id, project_id, day, kind, ref, name, trade, hours, source) values ($1,$2,$3,$4,'timesheet',$5,$6,$7,$8,'ocr')
          on conflict (project_id, day, kind, ref) do update set hours = excluded.hours, name = excluded.name, trade = excluded.trade, source = 'ocr'`,
          [p.org_id, p.client_company_id, p.id, x.date, (r.employee_no || r.name).slice(0, 80), r.name || null, r.trade || null, hours]);
      } else if (d.kind === "delivery_note") {
        const qty = Number(r.qty);
        if (!r.item) continue;
        if (!(qty > 0)) throw new Error(`Quantity "${r.qty}" for ${r.item} must be a number.`);
        await db.query(`insert into site_daily (org_id, client_company_id, project_id, day, kind, ref, name, trade, qty, uom, status, source) values ($1,$2,$3,$4,'delivery',$5,$6,$7,$8,$9,'in','ocr')
          on conflict (project_id, day, kind, ref) do update set qty = excluded.qty, uom = excluded.uom`,
          [p.org_id, p.client_company_id, p.id, x.date, `${x.docNo || "DN"} · ${r.item}`.slice(0, 200), r.item, x.docNo || null, qty, r.uom || null]);
      } else continue;
      n++;
    }
    await db.query("insert into project_files (org_id, client_company_id, project_id, category, title, storage_path, mime, record_date, source, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,'intake',$9)",
      [p.org_id, p.client_company_id, p.id, d.kind === "delivery_note" ? "delivery_note" : d.kind === "timesheet" ? "timesheet" : "other", `Scanned ${d.kind.replace("_", " ")} · ${d.file_name}`, d.storage_path, d.mime, x.date, s.id]);
    await db.query("update ocr_documents set status = 'applied', project_id = $2, applied_rows = $3, reviewed_by = $4, applied_at = now() where id = $1", [id, p.id, n, s.id]);
    return { rows: n, ref: p.ref };
  });
}

export async function ocrQueue(s: Session) {
  return withUser(s, (db) => rows<{ id: string; kind: string; status: string; file_name: string; low_confidence: number; applied_rows: number | null; created_at: string; ref: string | null; by: string | null }>(db,
    "select o.id, o.kind, o.status, o.file_name, o.low_confidence, o.applied_rows, o.created_at, p.ref, u.full_name by from ocr_documents o left join projects p on p.id = o.project_id left join profiles u on u.id = o.uploaded_by order by o.created_at desc limit 30"));
}

export async function ocrDocument(s: Session, id: string) {
  return withUser(s, (db) => one<{ id: string; kind: string; status: string; file_name: string; mime: string; project_id: string | null; extracted: OcrRead & { model: string; mode: string }; applied_rows: number | null }>(db,
    "select id, kind, status, file_name, mime, project_id, extracted, applied_rows from ocr_documents where id = $1", [id]));
}
