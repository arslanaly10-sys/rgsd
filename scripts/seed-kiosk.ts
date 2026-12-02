/* SAMPLE: worker PINs for the badge kiosk (sample PIN 4826 for three workers) and their answers on recent hours. */
import type { Client } from "pg";
import { scryptSync, randomBytes } from "node:crypto";

const hash = (pin: string) => { const salt = randomBytes(16); return `scrypt$${salt.toString("hex")}$${scryptSync(pin, salt, 32).toString("hex")}`; };

export async function seedKiosk({ db, org }: { db: Client; org: string }) {
  for (const b of ["BDG-1009", "BDG-1015", "BDG-1005"]) await db.query("update workers set pin_hash = $2, pin_set_at = now() where badge_uid = $1 and org_id = $3", [b, hash("4826"), org]);
  // Two workers already confirmed yesterday's hours on PRJ-26-001; one queried theirs.
  const list = (await db.query(
    `select t.org_id, t.client_company_id, w.id worker_id, t.ref, t.project_id, t.day, t.hours, w.badge_uid from site_daily t join workers w on w.employee_no = t.ref join projects p on p.id = t.project_id
     where p.ref = 'PRJ-26-001' and t.kind = 'timesheet' and w.badge_uid in ('BDG-1015','BDG-1005','BDG-1008')
       and t.day = (select max(x.day) from site_daily x where x.project_id = p.id and x.kind = 'timesheet' and x.day < current_date)`)).rows;
  for (const r of list) {
    const q = r.badge_uid === "BDG-1008";
    await db.query("insert into worker_acknowledgements (org_id, client_company_id, worker_id, project_id, day, ref, hours, response, note, device) values ($1,$2,$3,$4,$5,$9,$6,$7,$8,'site kiosk') on conflict do nothing",
      [r.org_id, r.client_company_id, r.worker_id, r.project_id, r.day, r.hours, q ? "query" : "agree", q ? "I stayed until 17:30 for the hand-back, 11 hours" : null, r.ref]);
  }
}
