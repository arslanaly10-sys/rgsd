import "server-only";
import type { Session } from "./auth";
import { one, rows, withSystem, withUser } from "./db";

/* Access equipment and temporary works: what's installed, when it was last checked, and what's due. */
export const KINDS = {
  mast_climber: ["Mast climbers", "منصات التسلق الصارية"], hoist: ["Hoists", "الرافعات"], cradle: ["Cradles", "المهود المعلقة"],
  v_deck: ["V-Deck suspended platforms", "منصات V-Deck المعلقة"], shoring: ["Slab shoring", "دعامات البلاطات"],
} as const;
export type Kind = keyof typeof KINDS;
export const CHECK_KINDS = { daily: "Daily pre-use check", weekly: "Weekly inspection", thorough_examination: "Thorough examination (6-monthly)", load_test: "Load test", pour_signoff: "Pre-pour sign-off", striking: "Striking (removal) approval", installation: "Installation handover", dismantling: "Dismantling" } as const;
export const CHECKLISTS: Record<Kind, [string, string][]> = {
  mast_climber: [["LIMITS", "Limit switches and overload device work"], ["BRAKES", "Brakes and drive"], ["TIES", "Mast ties and anchors secure"], ["GATES", "Gates and interlocks"], ["GUARDS", "Platform guardrails and toe boards"], ["DESCENT", "Emergency descent"]],
  hoist: [["LIMITS", "Limit switches and overload device work"], ["BRAKES", "Brakes and safety device"], ["TIES", "Mast ties and anchors secure"], ["GATES", "Landing and car gates interlocked"], ["SIGNS", "Rated load and passenger signs"]],
  cradle: [["ROPES", "Suspension ropes and terminations"], ["SECONDARY", "Secondary safety device / fall arrest"], ["ANCHOR", "Outriggers, counterweights or parapet clamps"], ["PLATFORM", "Platform, guardrails and toe boards"], ["CONTROLS", "Controls and emergency stop"]],
  v_deck: [["ROPES", "Suspension ropes and terminations"], ["SECONDARY", "Secondary ropes and arrest devices"], ["ANCHOR", "Anchorage to structure as designed"], ["DECK", "Deck panels and edge protection"], ["CONTROLS", "Hoists, controls and emergency stop"]],
  shoring: [["BASE", "Base plates and sole boards, props plumb"], ["SPACING", "Props / frames at design spacing"], ["BRACING", "Bracing complete"], ["HEADS", "Head jacks and primary beams seated"], ["DESIGN", "Approved design drawing on site"]],
};

export async function equipmentList(s: Session, kind?: string) {
  return withUser(s, (db) => rows<{ id: string; tag_no: string; kind: Kind; model: string | null; status: string; location_desc: string | null; site_code: string; site_name: string; rated_load_kg: number | null; height_m: string | null; last_daily_check: string | null; thorough_exam_due: string | null; operator_cert: string | null; notes: string | null; client: string }>(db,
    `select e.id, e.tag_no, e.kind, e.model, e.status, e.location_desc, si.code site_code, si.name site_name, e.rated_load_kg, e.height_m, e.last_daily_check::text, e.thorough_exam_due::text, e.operator_cert, e.notes, cc.name client
     from equipment e join sites si on si.id = e.site_id join client_companies cc on cc.id = e.client_company_id where ($1::text is null or e.kind = $1) and e.status <> 'dismantled' order by e.kind, e.tag_no`, [kind ?? null]));
}

export async function equipmentItem(s: Session, tag: string) {
  return withUser(s, async (db) => {
    const e = await one<{ id: string; tag_no: string; kind: Kind; model: string | null; serial: string | null; status: string; location_desc: string | null; site_code: string; site_name: string; rated_load_kg: number | null; height_m: string | null; installed_at: string | null; last_daily_check: string | null; thorough_exam_due: string | null; load_test_at: string | null; operator_cert: string | null; notes: string | null; rfid_epc: string | null; nfc_uid: string | null; client: string }>(db,
      `select e.*, e.installed_at::text, e.last_daily_check::text, e.thorough_exam_due::text, e.load_test_at::text, si.code site_code, si.name site_name, cc.name client
       from equipment e join sites si on si.id = e.site_id join client_companies cc on cc.id = e.client_company_id where e.tag_no = $1`, [tag]);
    if (!e) return null;
    const checks = await rows<{ kind: keyof typeof CHECK_KINDS; result: string; checked_at: string; by: string | null; notes: string | null; reader: string | null; checklist: { code: string; result: string }[] }>(db,
      "select c.kind, c.result, c.checked_at, p.full_name by, c.notes, c.reader, c.checklist from equipment_checks c left join profiles p on p.id = c.checked_by where c.equipment_id = $1 order by c.checked_at desc limit 30", [e.id]);
    return { e, checks };
  });
}

export async function recordCheck(s: Session, tag: string, x: { kind: keyof typeof CHECK_KINDS; items: Record<string, "pass" | "fail">; notes?: string; reader?: string }) {
  if (!s.isStaff) throw new Error("RGS records equipment checks.");
  if (!["admin", "ops_manager", "inspector", "site_supervisor", "hse_training"].includes(s.role)) throw new Error("Only inspectors, supervisors and HSE record equipment checks.");
  return withUser(s, async (db) => {
    const e = await one<{ id: string; org_id: string; client_company_id: string; kind: Kind; status: string; project_id: string | null }>(db, "select id, org_id, client_company_id, kind, status, project_id from equipment where tag_no = $1", [tag]);
    if (!e) throw new Error("Equipment not found.");
    if (["pour_signoff", "striking"].includes(x.kind) && e.kind !== "shoring") throw new Error("Pour and striking sign-offs apply to shoring only.");
    const list = CHECKLISTS[e.kind].map(([code]) => ({ code, result: x.items[code] ?? "pass" }));
    const result = list.some((i) => i.result === "fail") ? "fail" : "pass";
    if (result === "fail" && (x.notes?.trim().length ?? 0) < 5) throw new Error("Describe the failure (what, where, action taken).");
    await db.query("insert into equipment_checks (org_id, client_company_id, equipment_id, kind, result, checked_by, checklist, notes, reader) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [e.org_id, e.client_company_id, e.id, x.kind, result, s.id, JSON.stringify(list), x.notes?.trim() || null, x.reader || "manual"]);
    if (result === "fail") {
      await db.query("update equipment set status = 'out_of_service' where id = $1", [e.id]);
      await db.query("insert into notifications (org_id, client_company_id, kind, title, title_ar, link) values ($1,$2,'equipment',$3,$4,$5)",
        [e.org_id, e.client_company_id, `${tag} taken out of service after a failed ${CHECK_KINDS[x.kind].toLowerCase()}`, `${tag} خارج الخدمة بعد فحص غير ناجح`, `/client/equipment/${tag}`]);
    } else {
      if (x.kind === "daily") await db.query("update equipment set last_daily_check = (now() at time zone 'Asia/Riyadh')::date where id = $1", [e.id]);
      if (x.kind === "thorough_examination") await db.query("update equipment set thorough_exam_due = (now() at time zone 'Asia/Riyadh')::date + 182, status = 'in_service' where id = $1", [e.id]);
      if (x.kind === "load_test") await db.query("update equipment set load_test_at = (now() at time zone 'Asia/Riyadh')::date where id = $1", [e.id]);
      if (x.kind === "installation") await db.query("update equipment set status = 'in_service' where id = $1", [e.id]);
      if (x.kind === "pour_signoff") await db.query("update equipment set thorough_exam_due = null, notes = 'Pour signed off' where id = $1", [e.id]);
    }
    return { result };
  });
}

/** Due and overdue: thorough examinations within 14 days, and in-service items without today's daily check. */
export function dueState(e: { status: string; last_daily_check: string | null; thorough_exam_due: string | null; kind: string }) {
  const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  const days = e.thorough_exam_due ? Math.round((new Date(e.thorough_exam_due).getTime() - new Date(today).getTime()) / 864e5) : null;
  return { examOverdue: days !== null && days < 0, examSoon: days !== null && days >= 0 && days <= 14, examDays: days, dailyMissing: e.status === "in_service" && e.last_daily_check !== today };
}

/** Live rental meter: every component on hire, days on hire and the running cost, for the customer's own sites. */
export async function rentalMeter(s: Session) {
  return withUser(s, (db) => rows<{ id: string; site_code: string; site_name: string; sku: string; item: string; item_ar: string | null; category: string; qty: string; rate_day: string; start_date: string; status: string; days: number; cost: string; billed_until: string | null }>(db,
    `select oh.id, si.code site_code, si.name site_name, i.sku, i.name item, i.name_ar item_ar, i.category, oh.qty, oh.rate_day, oh.start_date::text, oh.status,
       ((now() at time zone 'Asia/Riyadh')::date - oh.start_date + 1)::int days,
       (oh.qty * oh.rate_day * ((now() at time zone 'Asia/Riyadh')::date - oh.start_date + 1))::numeric(14,2)::text cost, oh.last_billed_until::text billed_until
     from on_hire oh join sites si on si.id = oh.site_id join items i on i.id = oh.item_id where oh.status <> 'returned' order by si.code, i.category, i.name`));
}

export async function requestOffHire(s: Session, id: string) {
  if (s.isStaff || s.role === "client_viewer") throw new Error("The customer's site team requests off-hire.");
  // The customer may only read on-hire rows; RLS confirms the item is theirs, then the request is written as a system action.
  const mine = await withUser(s, (db) => one<{ org_id: string; site: string; item: string; qty: string }>(db,
    "select oh.org_id, si.code site, i.name item, oh.qty from on_hire oh join sites si on si.id = oh.site_id join items i on i.id = oh.item_id where oh.id = $1 and oh.status = 'on_hire'", [id]));
  if (!mine) throw new Error("This item is not on hire (or off-hire was already requested).");
  await withSystem(async (db) => {
    await db.query("update on_hire set status = 'off_hire_requested', off_hire_requested_at = now() where id = $1 and status = 'on_hire'", [id]);
    await db.query("insert into notifications (org_id, role, kind, title, title_ar, link) values ($1,'yard_logistics','off_hire',$2,$3,'/ops/fleet')",
      [mine.org_id, `Off-hire requested at ${mine.site}: ${Number(mine.qty)} × ${mine.item}`, `طلب إنهاء استئجار في ${mine.site}`]);
  }, { actorId: s.id });
}
