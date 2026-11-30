/* SAMPLE 180-day history for the command centre (metrics_daily, source = 'sample'), plus report schedules.
 * Shapes follow the business: Friday off, month-end invoicing, collections lagging 45–75 days, a few sites slipping. */
import type { Client } from "pg";

let seed = 20261130;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const around = (v: number, spread = 0.25) => Math.max(0, v * (1 + (rnd() * 2 - 1) * spread));
const LINES = ["scaffolding", "waterproofing", "insulation"] as const;

export async function seedMetrics({ db, org }: { db: Client; org: string }) {
  const q = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
  const sites = await q<{ id: string; code: string; client_company_id: string; lines: string[] | null; value: string | null; scaffolds: number; crew: number }>(`
    select si.id, si.code, si.client_company_id,
      (select array_agg(distinct l) from projects p, unnest(p.service_lines) l where p.site_id = si.id) lines,
      (select sum(contract_value) from projects p where p.site_id = si.id) value,
      (select count(*)::int from scaffolds sc where sc.site_id = si.id) scaffolds,
      (select count(*)::int from crew_assignments ca where ca.site_id = si.id) crew
    from sites si where si.org_id = $1 and si.status = 'active' order by si.code`, [org]);
  // Sites behind programme (earned < planned): the predictive view should catch them.
  const slipping = new Set(["KRN", "QDY", "JED"]);
  const rows: unknown[][] = [];
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  for (const s of sites) {
    const lines = (s.lines?.length ? s.lines : ["scaffolding"]).filter((l) => (LINES as readonly string[]).includes(l));
    const dailyValue = (Number(s.value ?? 0) || 1_200_000) / 300 / lines.length;
    const crew = Math.max(8, s.crew * 3);
    const tags = Math.max(4, s.scaffolds);
    const billed: Record<string, number[]> = Object.fromEntries(LINES.map((l) => [l, [] as number[]]));
    for (let d = 180; d >= 1; d--) {
      const day = new Date(today.getTime() - d * 864e5);
      const dow = day.getUTCDay(); // 5 = Friday
      const ramp = Math.min(1, (180 - d + 30) / 120); // mobilisation ramps up
      const work = dow === 5 ? 0.1 : dow === 6 ? 0.7 : 1;
      const monthEnd = new Date(day.getTime() + 864e5).getUTCDate() === 1;
      for (const line of lines) {
        const key = `${line}`;
        const share = line === "scaffolding" ? 0.5 : 0.25 + (lines.length === 1 ? 0.5 : 0);
        const head = Math.round(around(crew * share * ramp * work, 0.12));
        const saudi = Math.round(head * (0.22 + rnd() * 0.08));
        const planned = dailyValue * ramp * work;
        const earned = around(planned * (slipping.has(s.code) ? 0.8 : 1.02), 0.2);
        const invoiced = monthEnd ? around(dailyValue * 26 * ramp * 0.95, 0.1) : 0;
        if (invoiced) billed[key].push(invoiced);
        // Cash lands mid-month for the invoice raised about two months earlier (Aramco-style 60-day terms), sometimes short-paid.
        const collected = day.getUTCDate() === 15 + (s.code.charCodeAt(0) % 6) && billed[key].length > 1 ? billed[key].shift()! * (rnd() < 0.25 ? 0.7 : 1) : 0;
        const t = line === "scaffolding" ? Math.round(tags * ramp) : 0;
        const red = t ? Math.round(rnd() < 0.3 ? 1 + rnd() * 2 : 0) : 0;
        const yellow = t ? Math.round(t * (0.08 + rnd() * 0.1)) : 0;
        rows.push([org, s.client_company_id, s.id, day.toISOString().slice(0, 10), line, invoiced.toFixed(2), collected.toFixed(2), earned.toFixed(2), planned.toFixed(2),
          (head * (dow === 5 ? 0 : 10)).toFixed(1), head, saudi, line === "scaffolding" && work >= 0.7 ? Math.round(around(t / 5, 0.4)) : 0, Math.max(0, t - red - yellow), yellow, red,
          Math.round(around(slipping.has(s.code) ? 4 : 1.5, 0.6)), rnd() < 0.06 * work ? 1 : 0, rnd() < 0.002 ? 1 : 0]);
      }
    }
  }
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const ph = chunk.map((_, r) => `(${Array.from({ length: 19 }, (_, c) => `$${r * 19 + c + 1}`).join(",")},'sample')`).join(",");
    await db.query(`insert into metrics_daily (org_id, client_company_id, site_id, day, service_line, invoiced, collected, earned_value, planned_value, manhours, headcount, saudi_headcount,
      inspections, tags_green, tags_yellow, tags_red, findings_open, near_misses, recordables, source) values ${ph}`, chunk.flat());
  }

  // Report schedules: the GM's weekly pack, a site daily report, Aramco's own weekly digest.
  const who = async (email: string) => (await q<{ id: string; client_company_id: string | null }>("select id, client_company_id from profiles where email = $1", [email]))[0];
  const gm = await who("gm@demo.rgs"), ops = await who("ops@demo.rgs"), aramco = await who("exec.aramco@demo.rgs");
  const krn = sites.find((s) => s.code === "KRN");
  if (gm) await db.query("insert into report_schedules (org_id, owner_id, kind, cadence, send_at, recipients) values ($1,$2,'weekly_exec','weekly:0','07:00',$3), ($1,$2,'board_pack','monthly:1','08:00',$4)",
    [org, gm.id, ["gm@demo.rgs", "ops@demo.rgs"], ["board@rgsksa.example"]]);
  if (ops && krn) await db.query("insert into report_schedules (org_id, owner_id, kind, site_id, cadence, send_at, channel, recipients) values ($1,$2,'daily_site',$3,'daily','18:30','whatsapp',$4)", [org, ops.id, krn.id, ["+9665XXXXXX40"]]);
  if (aramco) await db.query("insert into report_schedules (org_id, client_company_id, owner_id, kind, cadence, send_at, recipients) values ($1,$2,$3,'weekly_exec','weekly:0','07:30',$4)", [org, aramco.client_company_id, aramco.id, ["exec.aramco@demo.rgs"]]);
}
