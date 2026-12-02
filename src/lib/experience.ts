import "server-only";
import { randomUUID } from "node:crypto";
import type { Session } from "./auth";
import { one, rows, withSystem, withUser } from "./db";
import { aiMode, provider } from "./ai/provider";
import { putFile, sniffMime } from "./storage";

/*
 * Customer experience beyond the contract party:
 *  - Asset owner: when RGS works under an EPC, the owner sees progress, safety and quality, never money.
 *  - Partners: equipment makers and third-party examiners see and update only what is shared with them.
 * Both read through scoped server queries (system role) that select a fixed, non-commercial set of columns.
 */

export async function ownerProjects(s: Session) {
  if (s.isStaff || !s.clientCompanyId) return [];
  return withSystem(async (db) => {
    const ps = await rows<{ id: string; ref: string; name: string; epc: string; site: string; site_id: string; end_date: string | null }>(db,
      `select p.id, p.ref, p.name, cc.name epc, si.code site, si.id site_id, p.end_date::text from projects p join client_companies cc on cc.id = p.client_company_id join sites si on si.id = p.site_id
       where p.owner_company_id = $1 and p.client_company_id <> $1 and p.org_id = $2 order by p.ref`, [s.clientCompanyId, s.orgId]);
    return Promise.all(ps.map(async (p) => ({
      ...p,
      areas: await rows<{ code: string; name: string; service_line: string; stage_pct: string; status: string }>(db, "select code, name, service_line, stage_pct, status from project_areas where project_id = $1 order by sort, code", [p.id]),
      tags: await rows<{ status: string; n: number }>(db, "select status, count(*)::int n from scaffolds where site_id = $1 group by 1", [p.site_id]),
      diaries: await rows<{ day: string; status: string; people: number }>(db, "select d.day::text as day, d.status, (select count(*)::int from diary_lines l where l.diary_id = d.id and l.section = 'manpower') people from site_diaries d where d.project_id = $1 and d.status <> 'draft' order by d.day desc limit 7", [p.id]),
      incidents: (await one<{ n: number }>(db, "select count(*)::int n from incidents where site_id = $1 and occurred_at > now() - interval '30 days'", [p.site_id]))!.n,
      findings: (await one<{ n: number }>(db, "select count(*)::int n from findings where project_id = $1 and status not in ('closed','rejected')", [p.id]))!.n,
      equipmentDown: (await one<{ n: number }>(db, "select count(*)::int n from equipment where site_id = $1 and status = 'out_of_service'", [p.site_id]))!.n,
    })));
  });
}

export async function partnerScope(s: Session) {
  if (s.isStaff || !s.clientCompanyId) return [];
  return withSystem((db) => rows<{ scope_id: string; can_upload: boolean; id: string; tag_no: string; kind: string; model: string | null; status: string; site: string; location_desc: string | null; thorough_exam_due: string | null; last_check: string | null }>(db,
    `select ps.id scope_id, ps.can_upload, e.id, e.tag_no, e.kind, e.model, e.status, si.code site, e.location_desc, e.thorough_exam_due::text,
       (select max(checked_at)::date::text from equipment_checks c where c.equipment_id = e.id) last_check
     from partner_scopes ps join equipment e on e.id = ps.equipment_id join sites si on si.id = e.site_id where ps.partner_company_id = $1 and ps.org_id = $2 order by e.tag_no`, [s.clientCompanyId, s.orgId]));
}

/** A partner's third-party thorough-examination report: stored, recorded against the equipment, next exam scheduled. */
export async function partnerReport(s: Session, equipmentId: string, x: { result: "pass" | "fail"; notes: string; file: { name: string; data: Buffer; mime: string } }) {
  if (s.role === "client_viewer") throw new Error("View-only users can't upload.");
  if (sniffMime(x.file.data, x.file.mime) !== "application/pdf") throw new Error("Upload the examination report as a PDF.");
  if (x.notes.trim().length < 5) throw new Error("Add a short summary of the examination.");
  return withSystem(async (db) => {
    const sc = await one<{ can_upload: boolean; org_id: string; client_company_id: string; project_id: string | null; tag_no: string; partner: string }>(db,
      `select ps.can_upload, e.org_id, e.client_company_id, e.project_id, e.tag_no, pc.name partner from partner_scopes ps join equipment e on e.id = ps.equipment_id join client_companies pc on pc.id = ps.partner_company_id
       where ps.partner_company_id = $1 and ps.equipment_id = $2`, [s.clientCompanyId, equipmentId]);
    if (!sc) throw new Error("This equipment is not shared with your company.");
    if (!sc.can_upload) throw new Error("Your company can view but not upload for this equipment.");
    const key = `${sc.org_id}/partners/${randomUUID()}.pdf`;
    await putFile(key, x.file.data, "application/pdf");
    await db.query("insert into equipment_checks (org_id, client_company_id, equipment_id, kind, result, notes, reader) values ($1,$2,$3,'thorough_examination',$4,$5,'manual')",
      [sc.org_id, sc.client_company_id, equipmentId, x.result, `Third-party examination by ${sc.partner} (${s.fullName}): ${x.notes.trim().slice(0, 400)}`]);
    await db.query(x.result === "pass" ? "update equipment set thorough_exam_due = current_date + 182, status = 'in_service' where id = $1" : "update equipment set status = 'out_of_service' where id = $1", [equipmentId]);
    if (sc.project_id) await db.query("insert into project_files (org_id, client_company_id, project_id, category, title, storage_path, mime, size_bytes, record_date, source) values ($1,$2,$3,'other',$4,$5,'application/pdf',$6, current_date, 'upload')",
      [sc.org_id, sc.client_company_id, sc.project_id, `Thorough examination report · ${sc.tag_no} · ${sc.partner}`, key, x.file.data.length]);
    await db.query("insert into notifications (org_id, role, kind, title, title_ar, link) values ($1,'ops_manager','partner',$2,$3,$4)",
      [sc.org_id, `${sc.partner} uploaded a thorough examination (${x.result}) for ${sc.tag_no}`, `تقرير فحص من ${sc.partner} لـ ${sc.tag_no}`, `/ops/equipment/${sc.tag_no}`]);
    return { tag: sc.tag_no };
  }, { actorId: s.id });
}

// ── Contract clauses ──
export async function clauses(s: Session, projectId: string, q?: string) {
  return withUser(s, (db) => q?.trim()
    ? rows<{ clause_no: string; title: string; body: string; rank: number }>(db,
      `select clause_no, title, body, ts_rank(tsv, websearch_to_tsquery('english', $2)) rank from contract_clauses
       where project_id = $1 and (tsv @@ websearch_to_tsquery('english', $2) or body ilike '%' || $2 || '%' or title ilike '%' || $2 || '%') order by rank desc, clause_no limit 8`, [projectId, q.trim()])
    : rows<{ clause_no: string; title: string; body: string; rank: number }>(db, "select clause_no, title, body, 0 rank from contract_clauses where project_id = $1 order by string_to_array(clause_no, '.')::int[]", [projectId]));
}

/** Answer a question from the contract only, quoting the clauses it relies on. */
export async function askContract(s: Session, projectId: string, question: string) {
  if (question.trim().length < 5) throw new Error("Ask a full question.");
  const words = question.toLowerCase().match(/[a-z]{4,}/g)?.filter((w) => !["what", "does", "when", "with", "that", "this", "have", "from", "about", "contract", "says", "there"].includes(w)) ?? [];
  const hits = await withUser(s, (db) => rows<{ clause_no: string; title: string; body: string }>(db,
    `select clause_no, title, body from contract_clauses where project_id = $1 and (tsv @@ to_tsquery('english', $2)) order by ts_rank(tsv, to_tsquery('english', $2)) desc limit 4`,
    [projectId, words.length ? words.map((w) => w.replace(/[^a-z]/g, "")).join(" | ") : "zzzz"]));
  if (!hits.length) return { answer: "The contract has no clause that matches this question. Ask RGS's commercial team.", clauses: [] as typeof hits, mode: aiMode() };
  if (aiMode() === "mock") {
    const c = hits[0];
    const sentences = c.body.split(/(?<=\.)\s+/);
    const best = sentences.map((t) => ({ t, n: words.filter((w) => t.toLowerCase().includes(w.slice(0, 5))).length })).sort((a, b) => b.n - a.n)[0];
    const quote = best && best.n > 0 ? best.t : c.body;
    return { answer: `Clause ${c.clause_no} (${c.title}) covers this: “${quote}”${hits.length > 1 ? ` See also clause ${hits.slice(1).map((h) => h.clause_no).join(", ")}.` : ""}`, clauses: hits, mode: "mock" as const };
  }
  const res = await provider().complete({ model: "fast", maxTokens: 500,
    system: "Answer only from the contract clauses given. Quote the clause number for every statement. If the clauses do not answer the question, say so. Two or three sentences, plain English.",
    messages: [{ role: "user", content: [{ type: "text", text: `<clauses>\n${hits.map((h) => `Clause ${h.clause_no} ${h.title}: ${h.body}`).join("\n")}\n</clauses>\nQuestion: ${question}` }] }] });
  const text = res.content.filter((b) => b.type === "text").map((b) => ("text" in b ? b.text : "")).join(" ").trim();
  return { answer: text || "No answer.", clauses: hits, mode: "live" as const };
}

// ── Control room ──
export async function controlRoom(s: Session, siteCode: string) {
  return withUser(s, async (db) => {
    const site = await one<{ id: string; code: string; name: string; zone: string }>(db, "select id, code, name, zone from sites where code = $1", [siteCode]);
    if (!site) return null;
    const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
    const q1 = async (sql: string) => (await one<{ n: number }>(db, sql, [site.id, today]))!.n;
    return {
      site, today,
      people: await q1("select count(distinct sd.ref)::int n from site_daily sd join projects p on p.id = sd.project_id where p.site_id = $1 and sd.day = $2 and sd.kind = 'timesheet'"),
      hours: await q1("select coalesce(sum(sd.hours), 0)::int n from site_daily sd join projects p on p.id = sd.project_id where p.site_id = $1 and sd.day = $2 and sd.kind = 'timesheet'"),
      green: await q1("select count(*)::int n from scaffolds where site_id = $1 and status = 'green' and $2::text is not null"),
      yellow: await q1("select count(*)::int n from scaffolds where site_id = $1 and status = 'yellow' and $2::text is not null"),
      red: await q1("select count(*)::int n from scaffolds where site_id = $1 and status = 'red' and $2::text is not null"),
      due: await q1("select count(*)::int n from scaffolds where site_id = $1 and status in ('green','yellow') and next_inspection_due <= $2::date"),
      equipmentDown: await q1("select count(*)::int n from equipment where site_id = $1 and status = 'out_of_service' and $2::text is not null"),
      deliveries: await q1("select count(*)::int n from site_daily sd join projects p on p.id = sd.project_id where p.site_id = $1 and sd.day = $2 and sd.kind = 'delivery'"),
      incidents: await q1("select count(*)::int n from incidents where site_id = $1 and (occurred_at at time zone 'Asia/Riyadh')::date = $2"),
      diaries: await rows<{ ref: string; status: string | null }>(db, "select p.ref, d.status from projects p left join site_diaries d on d.project_id = p.id and d.day = $2 where p.site_id = $1 order by p.ref", [site.id, today]),
      reads: await q1("select count(*)::int n from field_events where site_id = $1 and (recorded_at at time zone 'Asia/Riyadh')::date = $2"),
    };
  });
}
