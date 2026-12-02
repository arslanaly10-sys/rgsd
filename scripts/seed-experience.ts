/* SAMPLE: asset-owner view, partner companies with scoped equipment, and contracts as clauses. All names fictional. */
import type { Client } from "pg";

const CLAUSES: [string, string, string][] = [
  ["1", "Scope of work", "RGS shall supply, erect, inspect, modify and dismantle access scaffolding and carry out the insulation, waterproofing and fireproofing works listed in Appendix A, within the areas shown on the approved layout drawings."],
  ["2", "Contract price and rates", "The work is paid at the unit rates in Appendix B, measured jointly on site. Rental of scaffolding material is charged per day from delivery to collection at the daily rates in Appendix C."],
  ["3", "Measurement", "Quantities shall be measured by joint survey and recorded on measurement sheets signed weekly by both parties. Signed site diaries are evidence of manpower, hours and quantities for the day they cover."],
  ["4", "Daily site records", "RGS shall submit a daily site diary by 18:30 each working day. The Client's site representative shall approve it or record a dispute with reasons within one working day; an unanswered diary is deemed approved."],
  ["5", "Permits and access", "The Client shall issue work permits and site access by 07:00 each working day. Time lost because a permit or access is late is stand-by and is paid at the stand-by rates in Appendix B, provided it is recorded in the site diary."],
  ["6", "Weather", "Work at height stops when wind exceeds the limit in the method statement. Time lost to weather is excusable for programme purposes but is not paid as stand-by."],
  ["7", "Variations", "No variation shall be carried out without a written instruction from the Client. Variations are valued at the contract rates or, where no rate applies, at agreed fair rates. Claims for variations must be notified within 14 days of the instruction."],
  ["8", "Payment", "RGS shall submit monthly progress claims based on signed measurement sheets. The Client shall certify within 14 days and pay within 60 days of certification. Late payment carries a finance charge of 1% per month."],
  ["9", "Retention", "Ten percent of each certified amount is retained and released at handover, subject to the handover dossier being accepted and no open safety or quality findings."],
  ["10", "Safety", "RGS shall comply with the Client's HSE requirements and Saudi law. Scaffolds shall be tagged green, yellow or red after each inspection; no one may use a red-tagged scaffold. Any recordable incident shall be reported within 24 hours."],
  ["11", "Quality and inspection", "Inspections and tests follow the approved inspection and test plan. Hold points require the Client's witness; if the Client does not attend after 24 hours' notice, RGS may proceed and the hold point is deemed released."],
  ["12", "Equipment", "Mast climbers, hoists, cradles and suspended platforms shall have a thorough examination every six months by a competent person and a daily pre-use check. Equipment failing a check shall not be used until repaired and re-examined."],
  ["13", "Delay and liquidated damages", "If RGS fails to complete a milestone by its date for reasons within its control, it shall pay liquidated damages of 0.1% of the contract price per day, capped at 10% of the contract price."],
  ["14", "Handover and warranty", "At completion RGS shall deliver a handover dossier with final quantities, inspection and test records, sign-offs and warranties. Waterproofing carries a 10-year warranty and insulation a 2-year warranty from handover."],
  ["15", "Disputes", "The parties shall first try to settle any dispute at site level within 7 days, then between senior managers within 14 days, and failing that by arbitration in Riyadh under Saudi law."],
];

export async function seedExperience({ db, org }: { db: Client; org: string }) {
  const q = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
  const aramco = (await q<{ id: string }>("select id from client_companies where name like 'Saudi Aramco%'"))[0]?.id;
  if (aramco) await db.query("update projects set owner_company_id = $1 where ref = 'PRJ-26-007'", [aramco]);
  // Partners
  const P = async (name: string, nameAr: string) => (await q<{ id: string }>("insert into client_companies (org_id, name, name_ar, kind, trust_level) values ($1,$2,$3,'partner',2) returning id", [org, name, nameAr]))[0].id;
  const examiner = await P("Gulf Lifting Inspection (Sample partner)", "الخليج لفحص معدات الرفع (شريك تجريبي)");
  const oem = await P("Suspended Access OEM (Sample partner)", "مصنّع المنصات المعلقة (شريك تجريبي)");
  await db.query("insert into profiles (org_id, client_company_id, full_name, full_name_ar, email, role, title, locale) values ($1,$2,'Omar Haddad','عمر حداد','examiner.partner@demo.rgs','client_user','Lifting equipment examiner','en'), ($1,$3,'Lena Vogt','لينا فوغت','oem.partner@demo.rgs','client_viewer','Service engineer','en')", [org, examiner, oem]);
  for (const [tag, partner, up] of [["MCL-0001", examiner, true], ["MCL-0002", examiner, true], ["MCL-0004", examiner, true], ["HST-0006", examiner, true], ["CRD-0005", examiner, true], ["VDK-0003", oem, false]] as [string, string, boolean][])
    await db.query("insert into partner_scopes (org_id, partner_company_id, equipment_id, can_upload) select $1, $2, id, $3 from equipment where tag_no = $4", [org, partner, up, tag]);
  // Contract clauses for every project
  const projects = await q<{ id: string; client_company_id: string }>("select id, client_company_id from projects");
  for (const p of projects) for (const [no, title, body] of CLAUSES)
    await db.query("insert into contract_clauses (org_id, client_company_id, project_id, clause_no, title, body) values ($1,$2,$3,$4,$5,$6)", [org, p.client_company_id, p.id, no, title, body]);
}
