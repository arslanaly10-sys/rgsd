import "server-only";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import type { Session } from "./auth";
import { one, rows, withSystem, withUser } from "./db";

/*
 * Badge + PIN on a shared site device. Workers on Aramco sites carry no phone and have no email, so they don't
 * get accounts. The device is signed in by an RGS supervisor; a worker taps their RGS badge on the reader
 * (keyboard-wedge RFID/NFC or barcode) and enters a PIN. That opens a 3-minute worker view on that device:
 * their own hours, which they agree or query before the supervisor signs the daily diary.
 */

const COOKIE = "rgs_kiosk";
const MAX_FAILS = 5;
const LOCK_MIN = 15;
const SET_ROLES = ["admin", "ops_manager", "site_supervisor", "hse_training"];
const secret = () => new TextEncoder().encode(process.env.AUTH_SECRET || "dev-only-insecure-secret");

export function hashPin(pin: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(pin, salt, 32).toString("hex")}`;
}
function checkPin(pin: string, stored: string) {
  const [, salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  const a = scryptSync(pin, Buffer.from(salt, "hex"), 32), b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
export function pinProblem(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return "The PIN must be 4 to 6 digits.";
  if (/^(\d)\1+$/.test(pin)) return "Don't use the same digit repeated.";
  if ("0123456789".includes(pin) || "9876543210".includes(pin)) return "Don't use a run like 1234.";
  return null;
}

const cleanBadge = (b: string) => b.trim().toUpperCase().replace(/\s+/g, "");

/** A supervisor sets or resets a worker's PIN, with the worker present and their badge on the reader. */
export async function setWorkerPin(s: Session, badge: string, pin: string) {
  if (!SET_ROLES.includes(s.role)) throw new Error("Only a supervisor, HSE or operations manager can set PINs.");
  const bad = pinProblem(pin);
  if (bad) throw new Error(bad);
  const r = await withUser(s, (db) => one<{ full_name: string }>(db,
    "update workers set pin_hash = $2, pin_failed = 0, pin_locked_until = null, pin_set_at = now() where badge_uid = $1 and status = 'active' returning full_name", [cleanBadge(badge), hashPin(pin)]));
  if (!r) throw new Error("No active worker has that badge.");
  return r.full_name;
}

type Worker = { id: string; org_id: string; employee_no: string; full_name: string; full_name_ar: string | null; trade: string; pin_hash: string | null; pin_failed: number; locked: boolean; site_id: string | null };

/** Worker taps badge and enters PIN. Wrong PINs count; five in a row locks the badge for 15 minutes. */
export async function badgeSignIn(s: Session, badge: string, pin: string) {
  const w = await withUser(s, (db) => one<Worker>(db,
    `select id, org_id, employee_no, full_name, full_name_ar, trade, pin_hash, pin_failed, coalesce(pin_locked_until > now(), false) locked, current_site_id site_id
     from workers where badge_uid = $1 and status = 'active'`, [cleanBadge(badge)]));
  if (!w) throw new Error("Badge not recognised. Ask your supervisor.");
  if (w.locked) throw new Error(`Too many wrong PINs. This badge is locked for ${LOCK_MIN} minutes; your supervisor can reset the PIN.`);
  if (!w.pin_hash) throw new Error("No PIN set for this badge yet. Ask your supervisor to set one.");
  if (!checkPin(pin, w.pin_hash)) {
    const fails = w.pin_failed + 1;
    await withUser(s, (db) => db.query(`update workers set pin_failed = $2, pin_locked_until = case when $2 >= ${MAX_FAILS} then now() + interval '${LOCK_MIN} minutes' end where id = $1`, [w.id, fails]));
    throw new Error(fails >= MAX_FAILS ? `Wrong PIN. The badge is now locked for ${LOCK_MIN} minutes.` : `Wrong PIN. ${MAX_FAILS - fails} tries left.`);
  }
  await withUser(s, (db) => db.query("update workers set pin_failed = 0, pin_locked_until = null where id = $1", [w.id]));
  const token = await new SignJWT({ sub: w.id, purpose: "kiosk", dev: s.id }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("3m").sign(secret());
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/field/kiosk", maxAge: 180 });
  return w.full_name;
}

export async function kioskWorkerId(s: Session): Promise<string | null> {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  try {
    const p = (await jwtVerify(t, secret())).payload;
    return p.purpose === "kiosk" && p.dev === s.id && typeof p.sub === "string" ? p.sub : null;
  } catch { return null; }
}
export async function kioskSignOut() { (await cookies()).delete({ name: COOKIE, path: "/field/kiosk" }); }

/** What a worker sees on the device: last 7 days of their hours by project, their answer, and card expiry. */
export async function kioskView(s: Session, workerId: string) {
  return withUser(s, async (db) => {
    const w = await one<{ id: string; employee_no: string; full_name: string; full_name_ar: string | null; trade: string; badge_uid: string }>(db,
      "select id, employee_no, full_name, full_name_ar, trade, badge_uid from workers where id = $1", [workerId]);
    if (!w) return null;
    const days = await rows<{ project_id: string; project: string; day: string; hours: string; gate: string | null; source: string | null; response: string | null; note: string | null; diary: string | null }>(db,
      `select t.project_id, p.ref project, t.day::text as day, t.hours::text, (select g.hours::text from site_daily g where g.project_id = t.project_id and g.day = t.day and g.kind = 'gate' and g.ref = t.ref) gate, t.source,
         a.response, a.note, (select d.status from site_diaries d where d.project_id = t.project_id and d.day = t.day) diary
       from site_daily t join projects p on p.id = t.project_id
       left join worker_acknowledgements a on a.worker_id = $1 and a.project_id = t.project_id and a.day = t.day
       where t.kind = 'timesheet' and t.ref = $2 and t.day > current_date - 7 order by t.day desc, p.ref`, [w.id, w.employee_no]);
    const cards = await rows<{ kind: string; expires_on: string | null }>(db, "select kind, expires_on::text from certifications where worker_id = $1 order by expires_on nulls last", [w.id]);
    return { worker: w, days, cards };
  });
}

/** The worker agrees with the hours booked, or queries them with a short note (sent to the site supervisor). */
export async function acknowledge(s: Session, workerId: string, x: { projectId: string; day: string; response: "agree" | "query"; note?: string }) {
  if (x.response === "query" && (x.note ?? "").trim().length < 3) throw new Error("Say what is wrong, e.g. 'I worked 11 hours'.");
  return withUser(s, async (db) => {
    const t = await one<{ org_id: string; client_company_id: string; hours: string; ref: string; name: string; project: string; diary: string | null }>(db,
      `select t.org_id, t.client_company_id, t.hours::text, t.ref, t.name, p.ref project, (select d.status from site_diaries d where d.project_id = t.project_id and d.day = t.day) diary
       from site_daily t join projects p on p.id = t.project_id join workers w on w.employee_no = t.ref
       where w.id = $1 and t.project_id = $2 and t.day = $3 and t.kind = 'timesheet'`, [workerId, x.projectId, x.day]);
    if (!t) throw new Error("No hours booked for you on that day.");
    if (t.diary === "approved") throw new Error("That day is already co-signed with the client. Speak to your supervisor.");
    await db.query(`insert into worker_acknowledgements (org_id, client_company_id, worker_id, project_id, day, ref, hours, response, note, device, supervisor_id) values ($1,$2,$3,$4,$5,$10,$6,$7,$8,'site kiosk',$9)
      on conflict (worker_id, project_id, day) do update set response = excluded.response, note = excluded.note, hours = excluded.hours, supervisor_id = excluded.supervisor_id, created_at = now()`,
      [t.org_id, t.client_company_id, workerId, x.projectId, x.day, t.hours, x.response, x.note?.trim().slice(0, 300) || null, s.id, t.ref]);
    if (x.response === "query") await withSystem((sys) => sys.query("insert into notifications (org_id, role, kind, title, title_ar, link) values ($1,'site_supervisor','diary',$2,$3,$4)",
      [t.org_id, `${t.name} (${t.ref}) queried ${t.hours} h on ${t.project}, ${x.day}: ${x.note!.trim().slice(0, 120)}`, `استفسار ${t.name} عن ساعات ${t.project} بتاريخ ${x.day}`, `/ops/projects/${x.projectId}?tab=diary&day=${x.day}`]), { actorId: s.id });
    return t.name;
  });
}
