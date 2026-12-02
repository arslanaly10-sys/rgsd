/* SAMPLE: a fireproofing package, and access equipment (mast climbers, hoists, cradles, V-Deck, slab shoring) with checks. */
import { createHash } from "node:crypto";
import type { Client } from "pg";

const hex = (s: string, n: number) => createHash("sha256").update(s).digest("hex").slice(0, n).toUpperCase();

export async function seedEquipment({ db, org }: { db: Client; org: string }) {
  const q = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
  // Fireproofing on the Rabigh CDU-2 turnaround: structural steel and pipe-rack supports.
  const rbg = (await q<{ id: string; client_company_id: string }>("select id, client_company_id from projects where ref = 'PRJ-26-007'"))[0];
  if (rbg) {
    await db.query("update projects set service_lines = array_append(service_lines, 'fireproofing') where id = $1 and not ('fireproofing' = any(service_lines))", [rbg.id]);
    for (const [i, [code, name, nameAr, system, uom, boq, rate, inst, stage, pct]] of ([
      ["FP-S1", "Furnace support steel, 2-hour rating", "حديد دعم الفرن، تصنيف ساعتين", "cementitious", "m2", 420, 165, 260, "dft_check", 75],
      ["FP-S2", "Pipe-rack columns, 90-minute rating", "أعمدة حامل الأنابيب، 90 دقيقة", "intumescent", "m2", 310, 240, 95, "application", 38],
      ["FP-V1", "Vessel skirts", "قواعد الأوعية", "cementitious", "m2", 140, 175, 0, "not_started", 0],
    ] as const).entries()) {
      await db.query(`insert into project_areas (org_id, client_company_id, project_id, service_line, code, name, name_ar, system, uom, boq_qty, rate, installed_qty, approved_qty, stage, stage_pct, status, sort)
        values ($1,$2,$3,'fireproofing',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [org, rbg.client_company_id, rbg.id, code, name, nameAr, system, uom, boq, rate, inst, Math.max(0, inst - 40), stage, pct, inst ? "in_progress" : "not_started", 50 + i]);
    }
  }
  const site = async (code: string) => (await q<{ id: string; client_company_id: string; project: string | null }>(
    "select si.id, si.client_company_id, (select id from projects p where p.site_id = si.id order by ref limit 1) project from sites si where si.code = $1", [code]))[0];
  const today = new Date(Date.now() + 3 * 36e5); today.setUTCHours(0, 0, 0, 0);
  const d = (n: number) => new Date(today.getTime() + n * 864e5).toISOString().slice(0, 10);
  const insp = (await q<{ id: string }>("select id from profiles where email = 'inspector@demo.rgs'"))[0]?.id ?? null;
  const E: [string, string, string, string, string, number | null, number | null, string, string | null, number, number, string | null][] = [
    // site, kind, tag, make/model, location, rated load, height, status, operator cert, installed days ago, exam due in days, notes
    ["QDY", "mast_climber", "MCL-0001", "Sample twin-mast climber", "Sirocco Tower, east facade", 3200, 96, "in_service", "IPAF 3b + mast climber operator", 120, 40, null],
    ["QDY", "mast_climber", "MCL-0002", "Sample single-mast climber", "Sirocco Tower, north facade", 1800, 72, "in_service", "IPAF 3b + mast climber operator", 95, -3, "Thorough examination overdue: platform out of service until examined"],
    ["QDY", "v_deck", "VDK-0003", "VTS V-Deck (sample)", "Podium soffit, grid C-F", 600, 18, "in_service", "Suspended platform operator", 30, 150, null],
    ["BRG", "mast_climber", "MCL-0004", "Sample twin-mast climber", "Tower facade, south", 3000, 112, "in_service", "IPAF 3b + mast climber operator", 60, 120, null],
    ["BRG", "cradle", "CRD-0005", "Sample BMU cradle", "Roof parapet, west", 400, 120, "in_service", "Cradle operator", 45, 135, null],
    ["MKH", "hoist", "HST-0006", "Sample passenger/material hoist", "Tower A core", 2000, 88, "in_service", "Hoist operator", 80, 20, null],
    ["JED", "shoring", "SHR-0007", "Aluminium shoring frames (sample)", "Level 3 slab, bays 4-7", 0, 3.6, "in_service", null, 6, 1, "Pour planned tomorrow: pour sign-off needed"],
    ["JED", "cradle", "CRD-0008", "Sample temporary cradle", "Tower 2 facade, west", 300, 64, "installing", "Cradle operator", 1, 180, null],
  ];
  for (const [code, kind, tag, model, loc, load, h, status, cert, ago, due, notes] of E) {
    const s = await site(code);
    if (!s) continue;
    const eq = (await q<{ id: string }>(`insert into equipment (org_id, client_company_id, site_id, project_id, kind, tag_no, model, serial, rfid_epc, nfc_uid, rated_load_kg, height_m, location_desc, status,
        installed_at, last_daily_check, thorough_exam_due, load_test_at, operator_cert, notes) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) returning id`,
      [org, s.client_company_id, s.id, s.project, kind, tag, model, `SN-${hex(tag, 6)}`, `30350${hex(`epc:${tag}`, 19)}`, `04:${hex(`nfc:${tag}`, 12).match(/../g)!.join(":")}`, load || null, h,
        loc, due < 0 ? "out_of_service" : status, d(-ago), status === "installing" ? null : d(due < 0 ? -4 : 0), d(due), kind === "shoring" ? null : d(-ago + 1), cert, notes]))[0].id;
    const days = Math.min(ago, 6);
    for (let i = days; i >= (due < 0 ? 4 : 0); i--) {
      if (new Date(d(-i)).getUTCDay() === 5) continue;
      await db.query("insert into equipment_checks (org_id, client_company_id, equipment_id, kind, result, checked_by, checked_at, checklist, reader) values ($1,$2,$3,'daily','pass',$4, $5::date + time '06:40', $6, $7)",
        [org, s.client_company_id, eq, insp, d(-i), JSON.stringify([{ code: "LIMITS", result: "pass" }, { code: "BRAKES", result: "pass" }, { code: "GUARDS", result: "pass" }, { code: "TIES", result: "pass" }]), i % 2 ? "uhf_rfid" : "nfc"]);
    }
    if (kind !== "shoring") await db.query("insert into equipment_checks (org_id, client_company_id, equipment_id, kind, result, checked_by, checked_at, notes, reader) values ($1,$2,$3,'installation','pass',$4,$5,'Installed and load tested to 110% of rated load','manual')",
      [org, s.client_company_id, eq, insp, d(-ago + 1)]);
  }
}
