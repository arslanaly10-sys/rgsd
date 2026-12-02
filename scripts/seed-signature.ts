/* SAMPLE: CUI sensors with 14 days of readings, material shipments at every stage, and gate checks. */
import type { Client } from "pg";

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

export async function seedSignature({ db, org }: { db: Client; org: string }) {
  const q = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
  const areas = await q<{ id: string; code: string; name: string; project_id: string; client_company_id: string; ref: string; site: string; system: string | null }>(
    `select pa.id, pa.code, pa.name, pa.project_id, pa.client_company_id, p.ref, si.code site, pa.system from project_areas pa join projects p on p.id = pa.project_id join sites si on si.id = p.site_id
     where pa.service_line = 'insulation' and si.code in ('SDR','KRN','RBG') order by p.ref, pa.code`);
  let n = 0;
  for (const a of areas) {
    const hot = /hot|steam|transfer|crude|H\d/i.test(`${a.code} ${a.name} ${a.system}`);
    for (let k = 0; k < 2; k++) {
      n++;
      const tag = `CUI-${a.site}-${String(n).padStart(3, "0")}`;
      // Profiles: most dry; one wetting up after a cladding breach (high); two drifting (watch).
      const profile = n === 2 ? "breach" : n === 5 || n === 9 ? "drift" : "dry";
      const s = (await q<{ id: string }>("insert into cui_sensors (org_id, client_company_id, project_id, area_id, tag, location, line_service, installed_at) values ($1,$2,$3,$4,$5,$6,$7, current_date - 60) returning id",
        [org, a.client_company_id, a.project_id, a.id, tag, `${a.code} · ${k === 0 ? "6 o'clock, low point" : "near support saddle"}`, hot ? "Steam / hot process line" : "Process line"]))[0].id;
      const base = hot ? 120 : 45;
      const vals: string[] = [];
      for (let h = 14 * 24; h >= 0; h -= 6) {
        const day = 14 - h / 24;
        const m = profile === "breach" ? (day < 9 ? 6 + rnd() * 3 : Math.min(34, 8 + (day - 9) * 5 + rnd() * 2)) : profile === "drift" ? 7 + day * 0.6 + rnd() * 2 : 5 + rnd() * 3;
        vals.push(`('${s}', now() - interval '${h} hours', ${m.toFixed(2)}, ${(base + rnd() * 8 - 4).toFixed(2)})`);
      }
      await db.query(`insert into cui_readings (sensor_id, at, moisture_pct, temp_c) values ${vals.join(",")}`);
    }
  }
  // Material shipments
  const site = async (code: string) => (await q<{ id: string; client_company_id: string; project: string | null }>("select si.id, si.client_company_id, (select id from projects p where p.site_id = si.id order by ref limit 1) project from sites si where si.code = $1", [code]))[0];
  const S: [string, string, string, string, number, string, string, number, string | null, string | null][] = [
    ["KRN", "SH-26-0401", "Mineral wool 50 mm", "Gulf Insulation Co. (sample)", 1200, "m2", "delivered", -6, "Mohammad Aslam", "handheld"],
    ["KRN", "SH-26-0402", "Aluminium cladding 0.7 mm", "Arabian Metals (sample)", 900, "m2", "dispatched", 1, null, null],
    ["KRN", "SH-26-0403", "Stainless banding 19 mm", "Arabian Metals (sample)", 40, "roll", "received_yard", 4, null, null],
    ["SDR", "SH-26-0404", "Tube 6 m galvanised", "RGS stock transfer", 600, "each", "delivered", -2, "Biju Varghese", "nfc_badge"],
    ["SDR", "SH-26-0405", "PIR pipe sections 80 mm", "Insul-Tech KSA (sample)", 340, "lm", "ordered", 9, null, null],
    ["QDY", "SH-26-0406", "Mast sections 1.5 m", "Sample mast climber OEM", 24, "each", "dispatched", 0, null, null],
    ["JED", "SH-26-0407", "PVC membrane 1.5 mm", "Waterproof Arabia (sample)", 60, "roll", "delivered", -1, "Abdullah Al-Harbi", "handheld"],
    ["RBG", "SH-26-0408", "Cementitious fireproofing", "Sample PFP manufacturer", 180, "bag", "received_yard", 2, null, null],
    ["RBG", "SH-26-0409", "Intumescent coating", "Sample PFP manufacturer", 36, "drum", "ordered", 12, null, null],
    ["BRG", "SH-26-0410", "APP membrane 4 mm", "Waterproof Arabia (sample)", 120, "roll", "delivered", -9, "Site storekeeper", "paper"],
  ];
  for (const [code, ref, item, supplier, qty, uom, stage, eta, signer, via] of S) {
    const s = await site(code);
    if (!s) continue;
    const st = ["ordered", "received_yard", "dispatched", "delivered"].indexOf(stage);
    await db.query(`insert into material_shipments (org_id, client_company_id, project_id, site_id, ref, po_no, supplier, item, qty, uom, stage, ordered_at, received_at, dispatched_at, delivered_at, eta, vehicle, signed_by_name, signed_via)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, current_date + $12::int - 14, $13, $14, $15, current_date + $12::int, $16, $17, $18)`,
      [org, s.client_company_id, s.project, s.id, ref, `4500${118800 + qty}`, supplier, item, qty, uom, stage, eta,
        st >= 1 ? new Date(Date.now() + (eta - 4) * 864e5) : null, st >= 2 ? new Date(Date.now() + (eta - 1) * 864e5) : null, st >= 3 ? new Date(Date.now() + eta * 864e5) : null,
        st >= 2 ? `RGS-TRK-${10 + (qty % 7)}` : null, signer, via]);
  }
  // Gate history at KRN this morning: everyone allowed except the worker without BOSIET.
  const krn = await site("KRN");
  const people = await q<{ id: string; badge_uid: string; employee_no: string }>("select id, badge_uid, employee_no from workers where current_site_id = $1", [krn.id]);
  const sup = (await q<{ id: string }>("select id from profiles where email = 'supervisor@demo.rgs'"))[0]?.id ?? null;
  for (const w of people) {
    const denied = w.employee_no === "RGS-2008";
    await db.query("insert into gate_checks (org_id, site_id, worker_id, badge, result, reasons, reader, checked_at, checked_by) values ($1,$2,$3,$4,$5,$6,'nfc', date_trunc('day', now()) + interval '3 hours 20 minutes', $7)",
      [org, krn.id, w.id, w.badge_uid, denied ? "denied" : "allowed", denied ? ["No OPITO BOSIET"] : [], sup]);
  }
}
