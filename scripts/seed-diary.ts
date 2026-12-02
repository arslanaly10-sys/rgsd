/* SAMPLE gate-log hours and a week of co-signed site diaries (approved by both sides, one disputed on Karan yesterday). */
import type { Client } from "pg";

export async function seedDiary({ db, org }: { db: Client; org: string }) {
  const q = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
  // Gate / biometric hours for the restricted Aramco sites: usually within 30 min of the timesheet; one worker left early yesterday.
  await db.query(`insert into site_daily (org_id, client_company_id, project_id, day, kind, ref, name, trade, hours, source)
    select t.org_id, t.client_company_id, t.project_id, t.day, 'gate', t.ref, t.name, t.trade,
      case when t.day = (current_date + interval '3 hours')::date - 1 and t.ref = (select min(ref) from site_daily x where x.project_id = t.project_id and x.kind = 'timesheet') then t.hours - 3.5 else t.hours - 0.25 end, 'gate'
    from site_daily t join projects p on p.id = t.project_id join sites si on si.id = p.site_id where t.kind = 'timesheet' and si.zone = 'restricted'`);
  await db.query("update site_daily set source = case when (ascii(right(ref, 1)) % 3) = 0 then 'paper' else 'excel' end where kind = 'timesheet'");

  const ops = (await q<{ id: string; full_name: string }>("select id, full_name from profiles where email = 'ops@demo.rgs'"))[0];
  const projects = await q<{ id: string; ref: string; client_company_id: string; client_pm: string | null; pm_name: string | null }>(
    "select p.id, p.ref, p.client_company_id, p.client_pm_id client_pm, cp.full_name pm_name from projects p left join profiles cp on cp.id = p.client_pm_id where p.status = 'active' order by p.ref");
  const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  const WEATHER = ["33 °C, light wind", "31 °C, humid", "35 °C, dust in the afternoon", "30 °C, wind 20 kn offshore", "32 °C, clear"];
  for (const p of projects) {
    const days = (await q<{ day: string }>("select distinct day::text as day from site_daily where project_id = $1 and kind = 'timesheet' and day < $2 order by day desc limit 6", [p.id, today])).map((x) => x.day);
    for (const [i, day] of days.entries()) {
      const disputed = p.ref === "PRJ-26-004" && i === 0;
      const d = (await q<{ id: string }>(`insert into site_diaries (org_id, client_company_id, project_id, day, status, weather, summary, rgs_signed_by, rgs_signed_name, rgs_signed_at, client_signed_by, client_signed_name, client_signed_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9, $4::date + time '18:30', $10, $11, $4::date + interval '1 day' + time '08:10') returning id`,
        [org, p.client_company_id, p.id, day, disputed ? "disputed" : "approved", WEATHER[i % WEATHER.length], "Work as planned; see lines.", ops?.id ?? null, ops?.full_name ?? "RGS supervisor", p.client_pm, p.pm_name ?? "Client supervisor"]))[0].id;
      await db.query(`insert into diary_lines (org_id, client_company_id, diary_id, section, ref, text, hours, gate_hours, source, status, sort)
        select $1, $2, $3, 'manpower', t.ref, coalesce(t.name, t.ref) || coalesce(' · ' || t.trade, ''), t.hours, (select g.hours from site_daily g where g.project_id = t.project_id and g.day = t.day and g.kind = 'gate' and g.ref = t.ref), t.source, 'approved', row_number() over (order by t.trade, t.name)
        from site_daily t where t.project_id = $4 and t.day = $5 and t.kind = 'timesheet'`, [org, p.client_company_id, d, p.id, day]);
      await db.query(`insert into diary_lines (org_id, client_company_id, diary_id, section, ref, text, qty, uom, source, status, sort)
        select $1, $2, $3, case kind when 'materials' then 'materials' else 'deliveries' end, coalesce(trade, ref), case kind when 'materials' then ref else trade || ' · ' || name end, qty, uom, 'excel', 'approved', 100
        from site_daily where project_id = $4 and day = $5 and kind in ('materials','delivery')`, [org, p.client_company_id, d, p.id, day]);
      await db.query("insert into diary_lines (org_id, client_company_id, diary_id, section, text, status, sort) values ($1,$2,$3,'safety','No incidents reported','approved',200)", [org, p.client_company_id, d]);
      if (i === 2) await db.query("insert into diary_lines (org_id, client_company_id, diary_id, section, text, hours, cause, source, status, sort) values ($1,$2,$3,'delays','Hot-work permit issued at 10:40 instead of 07:00',3.5,'permit','manual','approved',150)", [org, p.client_company_id, d]);
      if (disputed) {
        await db.query(`update diary_lines set status = 'disputed', dispute_reason = 'Gate log shows he left site at 13:30; we accept 6.5 h', disputed_by = $2
          where id = (select id from diary_lines where diary_id = $1 and section = 'manpower' and gate_hours is not null and abs(hours - gate_hours) > 1 limit 1)`, [d, p.client_pm]);
        await db.query("update site_diaries set client_comment = 'All fine except one timesheet line.' where id = $1", [d]);
      }
    }
  }
}
