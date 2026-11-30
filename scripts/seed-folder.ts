/* SAMPLE shared-folder contents and a week of daily site records for every active project. */
import type { Client } from "pg";

export async function seedFolder({ db, org }: { db: Client; org: string }) {
  const q = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
  const projects = await q<{ id: string; ref: string; name: string; client_company_id: string; site_id: string; po: string | null; client: string; value: string; start: string; end: string; retention: string }>(
    `select p.id, p.ref, p.name, p.client_company_id, p.site_id, p.po_number po, cc.name client, p.contract_value value, p.start_date::text start, p.end_date::text "end", p.retention_pct retention
     from projects p join client_companies cc on cc.id = p.client_company_id where p.status = 'active' order by p.ref`);
  const ops = (await q<{ id: string }>("select id from profiles where email = 'ops@demo.rgs'"))[0]?.id ?? null;
  const fin = (await q<{ id: string }>("select id from profiles where role = 'finance' order by email limit 1"))[0]?.id ?? ops;
  const today = new Date(Date.now() + 3 * 36e5); today.setUTCHours(0, 0, 0, 0);
  const dayAgo = (n: number) => new Date(today.getTime() - n * 864e5).toISOString().slice(0, 10);
  const MAT: Record<string, [string, string, number][]> = {
    scaffolding: [["Tube 6 m", "each", 420], ["Double coupler", "each", 1600], ["Scaffold board 3.9 m", "each", 380], ["Base plate", "each", 140]],
    insulation: [["Mineral wool 50 mm", "m2", 260], ["Aluminium cladding 0.7 mm", "m2", 210], ["Stainless banding", "roll", 18]],
    waterproofing: [["APP membrane 4 mm", "roll", 64], ["PU coating", "drum", 22], ["Primer", "drum", 9]],
  };
  let n = 0;
  for (const p of projects) {
    const lines = (await q<{ l: string }>("select distinct service_line l from project_areas where project_id = $1", [p.id])).map((x) => x.l);
    const crew = await q<{ employee_no: string; full_name: string; trade: string }>(
      "select w.employee_no, w.full_name, w.trade from workers w where w.current_site_id = $1 and w.status = 'active' order by w.employee_no limit 12", [p.site_id]);
    const team = crew.length ? crew : await q<{ employee_no: string; full_name: string; trade: string }>("select employee_no, full_name, trade from workers where status = 'active' order by employee_no offset $1 limit 6", [(n++ * 5) % 40]);
    // A working week of timesheets, materials and deliveries (Friday off).
    for (let d = 6; d >= 0; d--) {
      const date = dayAgo(d), dow = new Date(date).getUTCDay();
      if (dow === 5) continue;
      for (const [i, w] of team.entries()) {
        if ((i + d) % 7 === 3) continue; // someone off each day
        await db.query("insert into site_daily (org_id, client_company_id, project_id, day, kind, ref, name, trade, hours) values ($1,$2,$3,$4,'timesheet',$5,$6,$7,$8)",
          [org, p.client_company_id, p.id, date, w.employee_no, w.full_name, w.trade.replace(/_/g, " "), dow === 6 ? 8 : 10]);
      }
      for (const l of lines) for (const [k, [item, uom, qty]] of (MAT[l] ?? []).entries()) {
        await db.query("insert into site_daily (org_id, client_company_id, project_id, day, kind, ref, name, qty, uom, status) values ($1,$2,$3,$4,'materials',$5,$5,$6,$7,$8)",
          [org, p.client_company_id, p.id, date, item, Math.max(0, qty - d * (k + 3)), uom, k === 2 && d === 0 && l === "scaffolding" ? "damaged" : "on_site"]);
      }
      if (d % 2 === 0) {
        const [item, uom] = (MAT[lines[0]] ?? MAT.scaffolding)[d % 3];
        await db.query("insert into site_daily (org_id, client_company_id, project_id, day, kind, ref, name, trade, qty, uom, status) values ($1,$2,$3,$4,'delivery',$5,$6,$7,$8,$9,'in')",
          [org, p.client_company_id, p.id, date, `DN-26-${1100 + n * 10 + d} · ${item}`, item, `DN-26-${1100 + n * 10 + d}`, 40 + d * 10, uom]);
      }
    }
    // Shared folder: contract set, planning, invoices, delivery notes, sign-offs, handover.
    const docs: [string, string, string[], number][] = [
      ["contract", `Signed contract · ${p.ref}`, [`Client: ${p.client}`, `Project: ${p.name}`, `PO: ${p.po ?? "per letter of award"}`, `Contract value: SAR ${Number(p.value).toLocaleString("en-US")} excl. VAT`, `Period: ${p.start} to ${p.end}`, `Retention: ${Number(p.retention ?? 10)}% released at handover`], 60],
      ["terms", "Terms and conditions (rev 1)", ["Clause 4: Measurement by joint survey, signed weekly", "Clause 7.2: Payment 60 days from certified claim", "Clause 9: Variations only on written instruction", "Clause 12: Weather and permit delays are excusable"], 60],
      ["planning", "Three-week look-ahead", ["Week 1: complete current areas", "Week 2: next areas, subject to permits", "Week 3: snagging and joint inspection"], 3],
    ];
    const invs = await q<{ id: string; ref: string; total: string; issued: string | null; due: string | null }>("select id, ref, total, issued_at::date::text issued, due_date::text due from invoices where (project_id = $1 or (project_id is null and site_id = $2)) and status in ('issued','paid') order by ref", [p.id, p.site_id]);
    for (const i of invs) docs.push(["invoice", `Invoice ${i.ref}`, [`Invoice ${i.ref}`, `Total SAR ${Number(i.total).toLocaleString("en-US")} incl. VAT`, `Issued ${i.issued ?? "-"} · due ${i.due ?? "-"}`, "ZATCA e-invoice: cleared (sample)"], 20]);
    docs.push(["delivery_note", `Delivery note DN-26-${1100 + n * 10}`, [`Delivered to ${p.ref}`, "Items per attached list; received by site supervisor"], 4]);
    const signed = await q<{ title: string; decided: string }>("select title, decided_at::date::text decided from signoffs where project_id = $1 and status = 'approved' order by decided_at desc limit 2", [p.id]);
    for (const so of signed) docs.push(["signoff", `Signed off: ${so.title}`, [so.title, `Approved ${so.decided}`], 10]);
    if (p.ref === "PRJ-26-001") docs.push(["handover_certificate", "Handover certificate · main roof", ["Main roof waterproofing handed over after 48 h flood test", "Warranty starts from handover date"], 2]);
    for (const [cat, title, body, ago] of docs) {
      await db.query("insert into project_files (org_id, client_company_id, project_id, category, title, mime, generated, record_date, source, uploaded_by, created_at) values ($1,$2,$3,$4,$5,'application/pdf',$6,$7,'system',$8, now() - make_interval(days => $9))",
        [org, p.client_company_id, p.id, cat, title, JSON.stringify({ lines: body }), dayAgo(ago), cat === "invoice" ? fin : ops, ago]);
    }
  }
}
