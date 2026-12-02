import "server-only";
import type { Session } from "./auth";
import { one, rows, withSystem, withUser, type Db } from "./db";

/*
 * Co-signed daily site diary. Built automatically from the day's records, signed by RGS, then approved or disputed
 * line by line by the client's supervisor. A dispute carries a reason and is settled by RGS on the same record,
 * so by invoicing time every hour and every quantity has already been agreed.
 */

export const SECTIONS = [
  ["manpower", "Manpower and hours", "القوى العاملة والساعات"], ["work", "Work done", "الأعمال المنجزة"], ["materials", "Materials on site", "المواد في الموقع"],
  ["deliveries", "Deliveries and returns", "التسليمات والمرتجعات"], ["delays", "Delays and stand-by", "التأخيرات والتوقف"], ["permits", "Permits", "التصاريح"], ["safety", "Safety", "السلامة"],
] as const;
export const CAUSES = { permit: ["Permit not issued", "تأخر التصريح"], weather: ["Weather", "الطقس"], client: ["Client hold / access", "إيقاف من العميل"], material: ["Material", "المواد"], rgs: ["RGS", "RGS"], other: ["Other", "أخرى"] } as const;
const APPROVERS = ["client_admin", "client_user", "client_consultant", "client_hse"];
const GATE_TOLERANCE_H = 1;

export type DiaryLine = { id: string; section: string; ref: string | null; text: string; qty: string | null; uom: string | null; hours: string | null; gate_hours: string | null; cause: string | null; source: string | null; status: string; dispute_reason: string | null; resolution: string | null };
export type Diary = { id: string; project_id: string; day: string; status: string; weather: string | null; summary: string | null; rgs_signed_name: string | null; rgs_signed_at: string | null; client_signed_name: string | null; client_signed_at: string | null; client_comment: string | null; client_company_id: string; org_id: string };

/** Create or refresh a draft diary from the day's records. Manually added delay lines are kept. */
export async function buildDiary(s: Session, projectId: string, day: string) {
  return withUser(s, async (db) => {
    const p = await one<{ id: string; org_id: string; client_company_id: string; site_id: string }>(db, "select id, org_id, client_company_id, site_id from projects where id = $1", [projectId]);
    if (!p) throw new Error("Project not found.");
    let d = await one<Diary>(db, "select *, day::text from site_diaries where project_id = $1 and day = $2", [projectId, day]);
    if (d && d.status !== "draft") return d;
    if (!d) d = (await one<Diary>(db, "insert into site_diaries (org_id, client_company_id, project_id, day) values ($1,$2,$3,$4) returning *, day::text", [p.org_id, p.client_company_id, p.id, day]))!;
    await db.query("delete from diary_lines where diary_id = $1 and coalesce(source, '') <> 'manual'", [d.id]);
    const add = (section: string, x: { ref?: string | null; text: string; qty?: number | string | null; uom?: string | null; hours?: number | string | null; gate_hours?: number | string | null; source?: string | null }, sort: number) =>
      db.query("insert into diary_lines (org_id, client_company_id, diary_id, section, ref, text, qty, uom, hours, gate_hours, source, sort) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
        [p.org_id, p.client_company_id, d!.id, section, x.ref ?? null, x.text, x.qty ?? null, x.uom ?? null, x.hours ?? null, x.gate_hours ?? null, x.source ?? null, sort]);

    const ts = await rows<{ ref: string; name: string | null; trade: string | null; hours: string; source: string; gate: string | null }>(db,
      `select t.ref, t.name, t.trade, t.hours, t.source, (select g.hours from site_daily g where g.project_id = t.project_id and g.day = t.day and g.kind = 'gate' and g.ref = t.ref) gate
       from site_daily t where t.project_id = $1 and t.day = $2 and t.kind = 'timesheet' order by t.trade, t.name`, [projectId, day]);
    let i = 0;
    for (const t of ts) await add("manpower", { ref: t.ref, text: `${t.name ?? t.ref}${t.trade ? ` · ${t.trade}` : ""}`, hours: t.hours, gate_hours: t.gate, source: t.source }, i++);
    const work = await rows<{ code: string; name: string; qty: string; uom: string; stage: string | null; notes: string | null }>(db,
      `select pa.code, pa.name, pe.qty, pa.uom, pe.stage, pe.notes from progress_entries pe join project_areas pa on pa.id = pe.area_id where pe.project_id = $1 and pe.entry_date = $2 order by pa.code`, [projectId, day]);
    for (const w of work) await add("work", { ref: w.code, text: `${w.code} ${w.name}${w.stage ? ` · ${w.stage.replace(/_/g, " ")}` : ""}${w.notes ? ` · ${w.notes.split(" · ")[0]}` : ""}`, qty: w.qty, uom: w.uom, source: "field" }, i++);
    const mats = await rows<{ ref: string; qty: string; uom: string | null; status: string | null }>(db, "select ref, qty, uom, status from site_daily where project_id = $1 and day = $2 and kind = 'materials' order by ref", [projectId, day]);
    for (const m of mats) await add("materials", { ref: m.ref, text: `${m.ref}${m.status && m.status !== "on_site" ? ` · ${m.status.replace(/_/g, " ")}` : ""}`, qty: m.qty, uom: m.uom, source: "excel" }, i++);
    const dels = await rows<{ ref: string; name: string | null; trade: string | null; qty: string; uom: string | null; status: string | null }>(db, "select ref, name, trade, qty, uom, status from site_daily where project_id = $1 and day = $2 and kind = 'delivery' order by ref", [projectId, day]);
    for (const x of dels) await add("deliveries", { ref: x.trade, text: `${x.trade} · ${x.name}${x.status === "out" ? " (returned)" : ""}`, qty: x.qty, uom: x.uom, source: "excel" }, i++);
    const permits = await rows<{ ref: string; kind: string }>(db, "select ref, kind from permits where project_id = $1 and status in ('active','closed') and valid_from::date <= $2 and valid_to::date >= $2", [projectId, day]);
    for (const x of permits) await add("permits", { ref: x.ref, text: `${x.ref} · ${x.kind.replace(/_/g, " ")}` }, i++);
    const inc = await rows<{ kind: string; title: string }>(db, "select kind, title from incidents where site_id = $1 and (occurred_at at time zone 'Asia/Riyadh')::date = $2", [p.site_id, day]);
    for (const x of inc) await add("safety", { text: `${x.kind.replace(/_/g, " ")}: ${x.title}` }, i++);
    if (!inc.length) await add("safety", { text: "No incidents reported" }, i++);
    return d;
  });
}

export async function addDelay(s: Session, diaryId: string, x: { cause: string; text: string; hours: number }) {
  if (!(x.cause in CAUSES)) throw new Error("Choose the cause of the delay.");
  if (x.text.trim().length < 5) throw new Error("Describe the delay.");
  return withUser(s, async (db) => {
    const d = await one<Diary>(db, "select * from site_diaries where id = $1", [diaryId]);
    if (!d || d.status !== "draft") throw new Error("Delays can be added while the diary is a draft.");
    await db.query("insert into diary_lines (org_id, client_company_id, diary_id, section, text, hours, cause, source, sort) values ($1,$2,$3,'delays',$4,$5,$6,'manual',900)",
      [d.org_id, d.client_company_id, d.id, x.text.trim().slice(0, 300), x.hours || null, x.cause]);
  });
}

async function notify(db: Db, d: Diary, toClient: boolean, title: string, titleAr: string) {
  const link = `${toClient ? "/client" : "/ops"}/projects/${d.project_id}?tab=diary&day=${d.day}`;
  if (toClient) await db.query("insert into notifications (org_id, client_company_id, kind, title, title_ar, link) values ($1,$2,'diary',$3,$4,$5)", [d.org_id, d.client_company_id, title, titleAr, link]);
  else await db.query("insert into notifications (org_id, role, kind, title, title_ar, link) select $1, r, 'diary', $2, $3, $4 from unnest(array['ops_manager','site_supervisor']) r", [d.org_id, title, titleAr, link]);
}

export async function submitDiary(s: Session, diaryId: string, x: { name: string; weather?: string; summary?: string }) {
  if (!s.isStaff) throw new Error("RGS signs the diary first.");
  if (x.name.trim().length < 3) throw new Error("Type your full name to sign.");
  return withUser(s, async (db) => {
    const d = await one<Diary & { ref: string }>(db, "select sd.*, sd.day::text, p.ref from site_diaries sd join projects p on p.id = sd.project_id where sd.id = $1", [diaryId]);
    if (!d || d.status !== "draft") throw new Error("Only a draft diary can be submitted.");
    await db.query("update site_diaries set status = 'submitted', weather = $2, summary = $3, rgs_signed_by = $4, rgs_signed_name = $5, rgs_signed_at = now() where id = $1",
      [diaryId, x.weather?.trim() || null, x.summary?.trim() || null, s.id, x.name.trim()]);
    await notify(db, d, true, `Site diary for ${d.ref}, ${d.day}, is ready for your approval`, `يومية الموقع ${d.ref} بتاريخ ${d.day} جاهزة لاعتمادك`);
    return d;
  });
}

/** Client supervisor: approve everything, or dispute lines with a reason; then sign. */
export async function reviewDiary(s: Session, diaryId: string, x: { disputes: Record<string, string>; name: string; comment?: string }) {
  if (s.isStaff || !APPROVERS.includes(s.role)) throw new Error("Only the client's site representatives can approve or dispute the diary.");
  if (x.name.trim().length < 3) throw new Error("Type your full name to sign.");
  const disputes = Object.entries(x.disputes).filter(([, r]) => r.trim());
  if (disputes.some(([, r]) => r.trim().length < 5)) throw new Error("Give a reason for each disputed line (at least 5 characters).");
  return withUser(s, async (db) => {
    const d = await one<Diary & { ref: string }>(db, "select sd.*, sd.day::text, p.ref from site_diaries sd join projects p on p.id = sd.project_id where sd.id = $1", [diaryId]);
    if (!d || d.status !== "submitted") throw new Error("This diary is not waiting for your approval.");
    for (const [lineId, reason] of disputes) await db.query("update diary_lines set status = 'disputed', dispute_reason = $3, disputed_by = $4 where id = $1 and diary_id = $2", [lineId, diaryId, reason.trim().slice(0, 300), s.id]);
    await db.query("update diary_lines set status = 'approved' where diary_id = $1 and status in ('pending','resolved')", [diaryId]);
    const status = disputes.length ? "disputed" : "approved";
    await db.query("update site_diaries set status = $2, client_signed_by = $3, client_signed_name = $4, client_signed_at = now(), client_comment = $5 where id = $1", [diaryId, status, s.id, x.name.trim(), x.comment?.trim() || null]);
    // Notifying RGS staff is a system action: a client session may not address staff roles directly.
    if (disputes.length) await withSystem((sys) => notify(sys, d, false, `${d.ref} ${d.day}: client disputed ${disputes.length} diary line(s)`, `${d.ref}: اعتراض العميل على ${disputes.length} بند`), { actorId: s.id });
    return { status, disputed: disputes.length };
  });
}

/** RGS settles a disputed line (optionally correcting the hours or quantity); when none remain, the client approves again. */
export async function resolveLine(s: Session, lineId: string, x: { resolution: string; hours?: number | null; qty?: number | null }) {
  if (!s.isStaff) throw new Error("RGS resolves disputed lines.");
  if (x.resolution.trim().length < 5) throw new Error("Explain how the line was settled.");
  return withUser(s, async (db) => {
    const l = await one<{ diary_id: string; status: string }>(db, "select diary_id, status from diary_lines where id = $1", [lineId]);
    if (!l || l.status !== "disputed") throw new Error("That line is not disputed.");
    await db.query("update diary_lines set status = 'resolved', resolution = $2, hours = coalesce($3, hours), qty = coalesce($4, qty) where id = $1", [lineId, x.resolution.trim().slice(0, 300), x.hours ?? null, x.qty ?? null]);
    const left = await one<{ n: number }>(db, "select count(*)::int n from diary_lines where diary_id = $1 and status = 'disputed'", [l.diary_id]);
    if (left!.n === 0) {
      const d = await one<Diary & { ref: string }>(db, "select sd.*, sd.day::text, p.ref from site_diaries sd join projects p on p.id = sd.project_id where sd.id = $1", [l.diary_id]);
      await db.query("update site_diaries set status = 'submitted', client_signed_at = null where id = $1", [l.diary_id]);
      await notify(db, d!, true, `${d!.ref} ${d!.day}: disputed lines settled, please re-approve`, `${d!.ref}: تمت معالجة الاعتراضات، يرجى إعادة الاعتماد`);
    }
    return { remaining: left!.n };
  });
}

export async function diaryView(s: Session, projectId: string, day?: string) {
  return withUser(s, async (db) => {
    const days = await rows<{ id: string; day: string; status: string; people: number; hours: string | null; disputed: number; mismatch: number }>(db,
      `select sd.id, sd.day::text, sd.status,
         (select count(*)::int from diary_lines l where l.diary_id = sd.id and l.section = 'manpower') people,
         (select sum(hours)::text from diary_lines l where l.diary_id = sd.id and l.section = 'manpower') hours,
         (select count(*)::int from diary_lines l where l.diary_id = sd.id and l.status = 'disputed') disputed,
         (select count(*)::int from diary_lines l where l.diary_id = sd.id and l.section = 'manpower' and l.gate_hours is not null and abs(l.hours - l.gate_hours) > ${GATE_TOLERANCE_H}) mismatch
       from site_diaries sd where sd.project_id = $1 order by sd.day desc limit 21`, [projectId]);
    const pick = day ? days.find((x) => x.day === day) : days[0];
    const diary = pick ? await one<Diary>(db, "select *, day::text from site_diaries where id = $1", [pick.id]) : null;
    const lines = diary ? await rows<DiaryLine>(db, "select id, section, ref, text, qty::text, uom, hours::text, gate_hours::text, cause, source, status, dispute_reason, resolution from diary_lines where diary_id = $1 order by sort, text", [diary.id]) : [];
    // Each worker's own answer from the site kiosk (badge + PIN): agreed, or queried with a note.
    const acks = diary ? await rows<{ ref: string; response: "agree" | "query"; note: string | null; hours: string | null }>(db,
      "select ref, response, note, hours::text from worker_acknowledgements where project_id = $1 and day = $2", [projectId, diary.day]) : [];
    return { days, diary, lines, tolerance: GATE_TOLERANCE_H, acks: Object.fromEntries(acks.map((a) => [a.ref, a])) };
  });
}
