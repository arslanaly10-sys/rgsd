/* SAMPLE trust levels and history, connectors (RGS's own and per client), sync runs and a CRM pipeline. */
import type { Client } from "pg";
import { CONNECTORS } from "../src/lib/tenancy-catalogue";

export async function seedTenancy({ db, org }: { db: Client; org: string }) {
  const q = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
  const cc = Object.fromEntries((await q<{ id: string; name: string }>("select id, name from client_companies where org_id = $1", [org])).map((c) => [c.name.split(" ")[0].toLowerCase(), c.id]));
  const who = async (email: string) => (await q<{ id: string }>("select id from profiles where email = $1", [email]))[0]?.id ?? null;
  const gm = await who("gm@demo.rgs"), bd = await who("bd@demo.rgs"), admin = await who("admin@demo.rgs"), est = await who("estimating@demo.rgs");

  // [company key, level, months as client, vendor code, domain, sso, dsa, history [months ago, from, to, reason]]
  const T: [string, number, number, string | null, string | null, Record<string, unknown>, boolean, [number, number, number, string][]][] = [
    ["saudi", 4, 26, "10045872", "aramco.com", { protocol: "saml", issuer: "https://sts.windows.net/aramco-tenant-sample/", metadata_url: "https://login.microsoftonline.com/sample/federationmetadata.xml", enforced: true, provider: "Microsoft Entra ID" }, true,
      [[26, 0, 1, "Pilot: Karan cellar deck access scaffold, single PO"], [20, 1, 2, "Pilot delivered with zero recordables; paid within terms"], [11, 2, 3, "DSA signed, SSO live, Ariba PO-flip invoicing agreed"], [3, 3, 4, "Offshore framework call-off; field ledger used for restricted platforms"]]],
    ["sadara", 3, 14, "SDR-V-22871", "sadara.com", { protocol: "oidc", issuer: "https://sadara.okta.com/oauth2/default", client_id: "0oa-sample-onesite", enforced: false, provider: "Okta" }, true,
      [[14, 0, 1, "Turnaround access scaffold trial"], [9, 1, 2, "Unit 4 turnaround contract"], [2, 2, 3, "SSO via Okta and SAP S/4 invoice sync in sandbox"]]],
    ["al", 2, 10, null, "albargash.example", {}, false, [[10, 0, 1, "Roof waterproofing trial"], [7, 1, 2, "Tower package awarded"]]],
    ["qiddiya", 2, 6, null, null, {}, false, [[6, 0, 1, "First package"], [4, 1, 2, "Arena waterproofing awarded"]]],
    ["red", 2, 5, null, null, {}, false, [[5, 0, 1, "Corniche T2 pilot"], [3, 1, 2, "Full basement and roof package"]]],
    ["makkah", 1, 3, null, null, {}, false, [[3, 0, 1, "Hotel towers roof pilot"]]],
    ["west", 1, 2, null, null, {}, false, [[2, 0, 1, "CDU-2 turnaround pilot"]]],
  ];
  for (const [key, level, months, vendor, domain, sso, dsa, hist] of T) {
    const id = cc[key];
    if (!id) continue;
    await db.query(`update client_companies set trust_level = $2, trust_since = now() - make_interval(months => $3), created_at = now() - make_interval(months => $4), vendor_code = $5, email_domain = $6, sso = $7,
      dsa_signed_at = case when $8 then now() - interval '11 months' end, dsa_version = case when $8 then 'DSA-2025.2' end, branding = $9 where id = $1`,
      [id, level, hist.at(-1)![0], months, vendor, domain, JSON.stringify(sso), dsa, JSON.stringify(level >= 4 ? { display_name: "Aramco Offshore · RGS Contractor Portal", accent: "#00843D", logo_text: "ARAMCO × RGS" } : {})]);
    for (const [ago, from, to, reason] of hist) await db.query("insert into trust_events (org_id, client_company_id, from_level, to_level, reason, decided_by, created_at) values ($1,$2,$3,$4,$5,$6, now() - make_interval(months => $7))", [org, id, from, to, reason, gm ?? admin, ago]);
  }

  // Connectors: RGS's own systems and the client-side interlinks that match each client's level.
  const I = async (company: string | null, kind: string, status: string, extra: Record<string, unknown> = {}) => {
    const c = CONNECTORS[kind];
    const r = await q<{ id: string }>(`insert into connectors (org_id, client_company_id, kind, category, name, status, mapping, direction, config, last_sync_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9, case when $6 = 'connected' then now() - interval '3 hours' end) returning id`,
      [org, company, kind, c.category, c.name, status, JSON.stringify(c.mapping), c.direction, JSON.stringify({ protocol: c.protocol, secret_ref: `vault://${company ? "clients" : "rgs"}/${kind}`, ...extra })]);
    return r[0].id;
  };
  const fusion = await I(null, "oracle_fusion", "connected", { endpoint: "https://rgs-sample.fa.em2.oraclecloud.com", business_unit: "RGS KSA" });
  await I(null, "hubspot", "sandbox"); await I(null, "salesforce", "not_connected"); await I(null, "dynamics", "not_connected");
  await I(null, "power_bi", "connected", { workspace: "RGS Executive" }); await I(null, "oracle_ebs", "not_connected"); await I(null, "sap_ecc", "not_connected");
  const ariba = await I(cc.saudi, "ariba", "connected", { network_id: "AN01-SAMPLE-RGS", buyer: "Saudi Aramco" });
  await I(cc.saudi, "entra_id", "connected", { tenant: "aramco-tenant-sample" }); await I(cc.saudi, "sap_s4", "sandbox", { company_code: "1000 (sample)" });
  await I(cc.sadara, "sap_s4", "sandbox", { company_code: "SD01 (sample)" }); await I(cc.sadara, "okta", "connected");
  for (const [ig, entity, ok, failed, ago, log] of [
    [fusion, "AR invoices", 16, 0, 1, [{ ref: "INV-26-0001", status: "ok", message: "AR invoice created", external_id: "ORA-7f3a91c2d0" }]],
    [ariba, "PO flip invoices", 4, 2, 1, [{ ref: "INV-26-0002", status: "failed", message: "no PO number (the target matches invoices to POs)" }, { ref: "INV-26-0003", status: "ok", message: "Invoice accepted by Ariba Network", external_id: "ARI-12aa09f3c1" }]],
  ] as [string, string, number, number, number, unknown[]][]) {
    await db.query("insert into connector_runs (org_id, connector_id, entity, direction, records, ok, failed, log, started_at, finished_at, started_by) values ($1,$2,$3,'push',$4,$5,$6,$7, now() - make_interval(days => $8), now() - make_interval(days => $8), $9)",
      [org, ig, entity, ok + failed, ok, failed, JSON.stringify(log), ago, admin]);
  }

  // CRM pipeline (fictional opportunities).
  const O: [string, string, string, string, number, number, string[], string, number, string, string | null, string | null][] = [
    ["OP-26-001", "Saudi Aramco · Offshore Projects (Sample)", "Marjan increment: offshore access and insulation", "tender", 8_400_000, 40, ["scaffolding", "insulation"], "aramco_ariba", 45, "Clarification meeting 3 Dec; submit technical by 10 Dec", "saudi", "RFQ 6000012345 (sample)"],
    ["OP-26-002", "Saudi Aramco · Offshore Projects (Sample)", "Zuluf platforms CUI insulation call-off", "negotiation", 3_150_000, 70, ["insulation"], "existing_client", 20, "Commercial clarifications on rates for 2027", "saudi", null],
    ["OP-26-003", "Sadara Chemical Company (Sample)", "TA 2027 Units 2 and 5 access", "submitted", 2_600_000, 50, ["scaffolding"], "existing_client", 30, "Awaiting technical evaluation", "sadara", null],
    ["OP-26-004", "SABIC Jubail (prospect, sample)", "Cooling tower waterproofing", "qualified", 950_000, 25, ["waterproofing"], "referral", 60, "Site visit with maintenance manager", null, null],
    ["OP-26-005", "NEOM Oxagon (prospect, sample)", "Port buildings roof heat-proofing", "lead", 4_200_000, 10, ["waterproofing", "insulation"], "etimad", 120, "Register on supplier portal", null, null],
    ["OP-26-006", "Ma'aden (prospect, sample)", "Phosphate plant access framework", "qualified", 6_500_000, 20, ["scaffolding"], "tender_portal", 75, "Prequalification documents due", null, null],
    ["OP-26-007", "Qiddiya Contractors JV (Sample)", "Water park structures waterproofing", "negotiation", 1_850_000, 65, ["waterproofing"], "existing_client", 15, "Final price agreed in principle", "qiddiya", null],
    ["OP-26-008", "Red Sea Global (prospect, sample)", "Resort villas roof insulation", "lead", 1_200_000, 10, ["insulation"], "inbound", 90, "Call back after design freeze", null, null],
    ["OP-26-009", "SATORP (prospect, sample)", "Refinery TA scaffolding", "won", 2_100_000, 100, ["scaffolding"], "tender_portal", -10, "Onboard as a new client", null, null],
    ["OP-26-010", "Al Bargash Developments (Sample)", "Tower 2 facade access", "lost", 780_000, 0, ["scaffolding"], "existing_client", -25, "", "al", null],
  ];
  for (const [ref, account, title, stage, value, prob, lines, source, closeIn, next, key, tender] of O) {
    const r = await q<{ id: string }>(`insert into crm_opportunities (org_id, client_company_id, ref, account_name, title, stage, value, probability, service_lines, source, close_date, owner_id, next_step, tender_ref, lost_reason, created_at, external_ids)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, current_date + $11::int, $12, $13, $14, $15, now() - interval '40 days', $16) returning id`,
      [org, key ? cc[key] : null, ref, account, title, stage, value, prob, lines, source, closeIn, stage === "lead" || stage === "qualified" ? bd : est ?? bd, next || null, tender, stage === "lost" ? "Price: 9% above the winning bid" : null, JSON.stringify(stage === "lead" ? {} : { hubspot: `HS-${ref.slice(-3)}884` })]);
    await db.query("insert into crm_activities (org_id, opportunity_id, kind, body, by_id, created_at) values ($1,$2,'note',$3,$4, now() - interval '20 days')", [org, r[0].id, `Opportunity logged from ${source.replace(/_/g, " ")}.`, bd]);
    if (["tender", "submitted", "negotiation"].includes(stage)) await db.query("insert into crm_activities (org_id, opportunity_id, kind, body, by_id, created_at) values ($1,$2,'meeting',$3,$4, now() - interval '6 days')", [org, r[0].id, "Scope walk-down with the client's maintenance planner.", est ?? bd]);
  }
}
