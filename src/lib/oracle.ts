import "server-only";
import type { Session } from "./auth";
import { one, rows, withUser, type Db } from "./db";

/*
 * Oracle E-Business Suite R12, nightly file exchange (Stage 2 without opening Oracle's APIs).
 * OneSite → Oracle: approved timesheets (Projects timecards), approved measurements, deliveries.
 * Oracle → OneSite: AR invoices, AR receipts, purchase orders. Every run is logged per record.
 * Column names follow the EBS open-interface conventions so group IT can load them with standard tools.
 */
export const EXPORTS = {
  timesheets: { label: "Approved timesheets → PA timecards", file: "ONESITE_PA_TIMECARDS" },
  measurements: { label: "Approved measurements → billing events", file: "ONESITE_PA_BILLING_EVENTS" },
  deliveries: { label: "Site deliveries → INV receipts", file: "ONESITE_INV_RECEIPTS" },
} as const;
export const IMPORTS = {
  ar_invoices: { label: "AR invoices (RA_CUSTOMER_TRX)", cols: ["TRX_NUMBER", "CUSTOMER_NUMBER", "TRX_DATE", "DUE_DATE", "AMOUNT", "STATUS"] },
  ar_receipts: { label: "AR receipts (AR_CASH_RECEIPTS)", cols: ["RECEIPT_NUMBER", "TRX_NUMBER", "RECEIPT_DATE", "AMOUNT"] },
  purchase_orders: { label: "Purchase orders (PO_HEADERS / PO_LINES)", cols: ["PO_NUMBER", "SUPPLIER", "ITEM_DESCRIPTION", "QUANTITY", "UOM", "NEED_BY_DATE", "SHIP_TO_SITE"] },
} as const;

const csvCell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCsv = (list: Record<string, unknown>[]) => (list.length ? [Object.keys(list[0]).join(","), ...list.map((r) => Object.values(r).map(csvCell).join(","))].join("\n") : "");

export async function exportFile(s: Session, kind: keyof typeof EXPORTS, from: string, to: string) {
  if (!s.isStaff) throw new Error("RGS staff only.");
  return withUser(s, async (db) => {
    let data: Record<string, unknown>[] = [];
    if (kind === "timesheets") data = await rows(db,
      `select d.day as "EXPENDITURE_ITEM_DATE", p.ref as "PROJECT_NUMBER", coalesce(p.po_number, '') as "CUSTOMER_PO", l.ref as "EMPLOYEE_NUMBER", split_part(l.text, ' · ', 1) as "EMPLOYEE_NAME",
         coalesce(split_part(l.text, ' · ', 2), '') as "EXPENDITURE_TYPE", l.hours as "QUANTITY", 'HOURS' as "UNIT_OF_MEASURE", coalesce(l.source, '') as "SOURCE", d.client_signed_name as "APPROVED_BY_CLIENT"
       from diary_lines l join site_diaries d on d.id = l.diary_id join projects p on p.id = d.project_id
       where l.section = 'manpower' and l.status in ('approved','resolved') and d.status = 'approved' and d.day between $1 and $2 order by d.day, p.ref, l.ref`, [from, to]);
    if (kind === "measurements") data = await rows(db,
      `select pe.entry_date as "EVENT_DATE", p.ref as "PROJECT_NUMBER", pa.code as "TASK_NUMBER", pa.service_line as "EVENT_TYPE", pe.qty as "QUANTITY", pa.uom as "UOM", pa.rate as "UNIT_RATE", (pe.qty * pa.rate)::numeric(14,2) as "BILL_AMOUNT"
       from progress_entries pe join project_areas pa on pa.id = pe.area_id join projects p on p.id = pe.project_id where pe.entry_date between $1 and $2 order by pe.entry_date, p.ref, pa.code`, [from, to]);
    if (kind === "deliveries") data = await rows(db,
      `select sd.day as "TRANSACTION_DATE", p.ref as "PROJECT_NUMBER", coalesce(sd.trade, '') as "SHIPMENT_NUM", sd.name as "ITEM_DESCRIPTION", sd.qty as "QUANTITY", coalesce(sd.uom, '') as "UOM", sd.status as "DIRECTION", sd.source as "SOURCE"
       from site_daily sd join projects p on p.id = sd.project_id where sd.kind = 'delivery' and sd.day between $1 and $2 order by sd.day, p.ref`, [from, to]);
    await logRun(db, s, `export ${kind}`, "push", data.length, data.length, 0, []);
    return { csv: toCsv(data), name: `${EXPORTS[kind].file}_${from}_${to}.csv`, rows: data.length };
  });
}

async function logRun(db: Db, s: Session, entity: string, direction: string, records: number, ok: number, failed: number, log: unknown[]) {
  let c = await one<{ id: string }>(db, "select id from connectors where kind = 'oracle_ebs' and client_company_id is null");
  if (!c) c = await one<{ id: string }>(db, "insert into connectors (org_id, kind, category, name, status, direction, config) values ($1,'oracle_ebs','erp','Oracle E-Business Suite R12','connected','both','{\"protocol\":\"Nightly CSV file exchange (SFTP)\"}') returning id", [s.orgId]);
  await db.query("update connectors set status = 'connected', last_sync_at = now(), config = config || '{\"protocol\":\"Nightly CSV file exchange (SFTP)\"}' where id = $1", [c!.id]);
  await db.query("insert into connector_runs (org_id, connector_id, entity, direction, records, ok, failed, log, finished_at, started_by) values ($1,$2,$3,$4,$5,$6,$7,$8, now(), $9)",
    [s.orgId, c!.id, entity, direction, records, ok, failed, JSON.stringify(log.slice(0, 200)), s.id]);
}

function parseCsv(text: string) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const split = (l: string) => { const out: string[] = []; let cur = "", q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()); };
  const head = split(lines[0] ?? "").map((h) => h.toUpperCase());
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i], v])) as Record<string, string>);
}

export async function importFile(s: Session, kind: keyof typeof IMPORTS, text: string) {
  if (!s.isStaff || !["admin", "finance", "ops_manager"].includes(s.role)) throw new Error("Finance, operations managers and admins load Oracle files.");
  const list = parseCsv(text);
  const missing = IMPORTS[kind].cols.filter((c) => list.length && !(c in list[0]));
  if (!list.length) throw new Error("The file has no rows.");
  if (missing.length) throw new Error(`Missing column(s): ${missing.join(", ")}.`);
  return withUser(s, async (db) => {
    const log: { ref: string; status: string; message: string }[] = [];
    for (const r of list) {
      try {
        if (kind === "ar_invoices") {
          const cc = await one<{ id: string; org_id: string }>(db, "select id, org_id from client_companies where oracle_customer_id = $1", [r.CUSTOMER_NUMBER]);
          if (!cc) throw new Error(`Customer ${r.CUSTOMER_NUMBER} has no OneSite client`);
          const amount = Number(r.AMOUNT); if (!(amount > 0)) throw new Error("Amount must be positive");
          const status = /PAID|CLOSED/i.test(r.STATUS) ? "paid" : "issued";
          const u = await db.query("update invoices set total = $2, due_date = $3, status = $4 where ref = $1", [r.TRX_NUMBER, amount, r.DUE_DATE || null, status]);
          if (!u.rowCount) await db.query("insert into invoices (org_id, client_company_id, ref, status, subtotal, vat, total, due_date, issued_at, zatca_status) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'cleared')",
            [cc.org_id, cc.id, r.TRX_NUMBER, status, (amount / 1.15).toFixed(2), (amount - amount / 1.15).toFixed(2), amount, r.DUE_DATE || null, r.TRX_DATE || new Date().toISOString()]);
          log.push({ ref: r.TRX_NUMBER, status: "ok", message: u.rowCount ? "updated" : "created" });
        } else if (kind === "ar_receipts") {
          const inv = await one<{ id: string; org_id: string; client_company_id: string }>(db, "select id, org_id, client_company_id from invoices where ref = $1", [r.TRX_NUMBER]);
          if (!inv) throw new Error(`Invoice ${r.TRX_NUMBER} not in OneSite`);
          const dup = await one(db, "select 1 from payments where reference = $1", [r.RECEIPT_NUMBER]);
          if (dup) { log.push({ ref: r.RECEIPT_NUMBER, status: "skipped", message: "already loaded" }); continue; }
          await db.query("insert into payments (org_id, client_company_id, invoice_id, amount, paid_on, method, reference) values ($1,$2,$3,$4,$5,'bank_transfer',$6)", [inv.org_id, inv.client_company_id, inv.id, Number(r.AMOUNT), r.RECEIPT_DATE, r.RECEIPT_NUMBER]);
          await db.query("update invoices i set status = 'paid' where i.id = $1 and (select coalesce(sum(amount), 0) from payments p where p.invoice_id = i.id) >= i.total", [inv.id]);
          log.push({ ref: r.RECEIPT_NUMBER, status: "ok", message: `SAR ${Number(r.AMOUNT).toLocaleString("en-US")} against ${r.TRX_NUMBER}` });
        } else {
          const site = await one<{ id: string; client_company_id: string }>(db, "select id, client_company_id from sites where code = $1", [r.SHIP_TO_SITE?.toUpperCase()]);
          const ref = `PO-${r.PO_NUMBER}-${(r.ITEM_DESCRIPTION || "").slice(0, 12).replace(/\W+/g, "")}`;
          const dup = await one(db, "select 1 from material_shipments where ref = $1", [ref]);
          if (dup) { log.push({ ref, status: "skipped", message: "already tracked" }); continue; }
          await db.query("insert into material_shipments (org_id, client_company_id, site_id, ref, po_no, supplier, item, qty, uom, stage, ordered_at, eta) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ordered', current_date, $10)",
            [s.orgId, site?.client_company_id ?? null, site?.id ?? null, ref, r.PO_NUMBER, r.SUPPLIER, r.ITEM_DESCRIPTION, Number(r.QUANTITY) || 0, r.UOM, r.NEED_BY_DATE || null]);
          log.push({ ref, status: "ok", message: `${r.ITEM_DESCRIPTION} → ${r.SHIP_TO_SITE || "yard"}` });
        }
      } catch (e) { log.push({ ref: r.TRX_NUMBER ?? r.RECEIPT_NUMBER ?? r.PO_NUMBER ?? "?", status: "failed", message: (e as Error).message }); }
    }
    const ok = log.filter((l) => l.status === "ok").length, failed = log.filter((l) => l.status === "failed").length;
    await logRun(db, s, `import ${kind}`, "pull", log.length, ok, failed, log);
    return { ok, failed, skipped: log.length - ok - failed, log };
  });
}

/** Import the output of RGS's own estimating packages (Excel/CSV: Section, Description, Qty, Unit, Rate) as a draft quote. */
export async function importEstimate(s: Session, x: { clientCompanyId: string; title: string; text: string }) {
  if (!s.isStaff) throw new Error("RGS staff only.");
  const list = parseCsv(x.text);
  const need = ["DESCRIPTION", "QTY", "UNIT", "RATE"].filter((c) => list.length && !(c in list[0]));
  if (!list.length || need.length) throw new Error(`The estimate needs columns Description, Qty, Unit, Rate${need.length ? ` (missing ${need.join(", ")})` : ""}.`);
  const lines = list.map((r) => ({ d: [r.SECTION, r.DESCRIPTION].filter(Boolean).join(" · "), q: Number(r.QTY), u: r.UNIT, r: Number(r.RATE) })).filter((l) => l.d && l.q > 0 && l.r >= 0);
  if (!lines.length) throw new Error("No priced lines in the file.");
  return withUser(s, async (db) => {
    const ref = (await one<{ ref: string }>(db, `select 'QT-' || to_char(now(),'YY') || '-' || lpad((coalesce(max(substring(ref from '\\d+$')::int), 0) + 1)::text, 4, '0') ref from quotes where org_id = $1`, [s.orgId]))!.ref;
    const subtotal = lines.reduce((a, l) => a + l.q * l.r, 0);
    const q = await one<{ id: string }>(db, `insert into quotes (org_id, client_company_id, ref, status, kind, subtotal, vat, total, valid_until, assumptions, prepared_by)
      values ($1,$2,$3,'draft','firm',$4,$5,$6, current_date + 30, $7, $8) returning id`,
      [s.orgId, x.clientCompanyId, ref, subtotal.toFixed(2), (subtotal * 0.15).toFixed(2), (subtotal * 1.15).toFixed(2), `${x.title}. Priced in RGS's estimating package and imported unchanged.`, s.id]);
    for (const [i, l] of lines.entries()) await db.query("insert into quote_lines (org_id, quote_id, description, qty, unit, rate, amount, sort) values ($1,$2,$3,$4,$5,$6,$7,$8)", [s.orgId, q!.id, l.d.slice(0, 300), l.q, l.u || "each", l.r, (l.q * l.r).toFixed(2), i]);
    return { id: q!.id, ref, lines: lines.length, total: subtotal * 1.15 };
  });
}
