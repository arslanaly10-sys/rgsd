import "server-only";
import { createHash } from "node:crypto";
import type { Session } from "./auth";
import { one, rows, withSystem, withUser, type Db } from "./db";

import { CONNECTORS, FEATURE_LEVEL, TRUST, trustAllows, type Feature } from "./tenancy-catalogue";
export { CONNECTORS, FEATURE_LEVEL, TRUST, trustAllows, type Feature };

export async function companyTrust(db: Db, companyId: string | null) {
  if (!companyId) return 4; // RGS staff see everything
  return (await one<{ trust_level: number }>(db, "select trust_level from client_companies where id = $1", [companyId]))?.trust_level ?? 1;
}

/** Evidence for the next step on the ladder, computed from what actually happened. */
export async function trustSignals(db: Db, companyId: string) {
  const r = await one<{ months: number; projects: number; done: number; invoices: number; late30: number; avg_late: string | null; users: number; active_users: number; findings_open: number; findings_overdue: number; tickets_open: number; dsa: boolean; sso: boolean }>(db, `
    select (extract(epoch from now() - cc.created_at) / 2592000)::int months,
      (select count(*)::int from projects p where p.client_company_id = cc.id) projects,
      (select count(*)::int from projects p where p.client_company_id = cc.id and p.status in ('completed','closed')) done,
      (select count(*)::int from invoices i where i.client_company_id = cc.id and i.status in ('issued','paid')) invoices,
      (select count(*)::int from payments pa join invoices i on i.id = pa.invoice_id where i.client_company_id = cc.id and pa.paid_on - i.due_date > 30) late30,
      (select avg(pa.paid_on - i.due_date)::numeric(6,1)::text from payments pa join invoices i on i.id = pa.invoice_id where i.client_company_id = cc.id) avg_late,
      (select count(*)::int from profiles pr where pr.client_company_id = cc.id) users,
      (select count(*)::int from profiles pr where pr.client_company_id = cc.id and pr.last_visit_at > now() - interval '30 days') active_users,
      (select count(*)::int from findings f where f.client_company_id = cc.id and f.status not in ('closed','rejected')) findings_open,
      (select count(*)::int from findings f where f.client_company_id = cc.id and f.status not in ('closed','rejected') and f.due_date < current_date) findings_overdue,
      (select count(*)::int from tickets t where t.client_company_id = cc.id and t.status not in ('closed','resolved')) tickets_open,
      cc.dsa_signed_at is not null dsa, coalesce(cc.sso->>'issuer', '') <> '' sso
    from client_companies cc where cc.id = $1`, [companyId]);
  if (!r) return null;
  const checks = [
    { key: "delivered", label: "Delivered work (projects or invoices)", ok: r.projects + r.invoices > 0, detail: `${r.projects} project(s), ${r.invoices} invoice(s)` },
    { key: "pays", label: "Pays on time (no payment > 30 days late)", ok: r.late30 === 0, detail: r.avg_late === null ? "no payments yet" : `average ${Number(r.avg_late).toFixed(0)} days vs due date, ${r.late30} late by 30+` },
    { key: "uses", label: "Uses the portal", ok: r.active_users > 0 || r.users > 1, detail: `${r.users} user(s), ${r.active_users} active in 30 days` },
    { key: "quality", label: "Findings closed on time", ok: r.findings_overdue === 0, detail: `${r.findings_open} open, ${r.findings_overdue} overdue` },
    { key: "dsa", label: "Data-sharing agreement signed", ok: r.dsa, detail: r.dsa ? "signed" : "not signed" },
    { key: "sso", label: "Single sign-on configured", ok: r.sso, detail: r.sso ? "configured" : "not configured" },
    { key: "tenure", label: "12 months as a client", ok: r.months >= 12, detail: `${r.months} month(s)` },
  ];
  const needs: Record<number, string[]> = { 2: ["delivered", "pays", "uses"], 3: ["delivered", "pays", "uses", "quality", "dsa", "sso"], 4: ["delivered", "pays", "uses", "quality", "dsa", "sso", "tenure"] };
  const ready = (lvl: number) => (needs[lvl] ?? []).every((k) => checks.find((c) => c.key === k)!.ok);
  const recommended = [4, 3, 2].find(ready) ?? 1;
  return { ...r, checks, needs, recommended, readyFor: (lvl: number) => ready(lvl) };
}

const extId = (kind: string, ref: string) => `${kind.slice(0, 3).toUpperCase()}-${createHash("sha1").update(kind + ref).digest("hex").slice(0, 10)}`;

/** Run one sync: build the outbound records from live data, validate each against the target's rules, log every record. */
export async function runSync(s: Session, integrationId: string) {
  return withUser(s, async (db) => {
    const ig = await one<{ id: string; org_id: string; kind: string; category: string; status: string; client_company_id: string | null }>(db, "select id, org_id, kind, category, status, client_company_id from connectors where id = $1", [integrationId]);
    if (!ig) throw new Error("Connector not found.");
    if (ig.status === "not_connected" || ig.status === "paused") throw new Error("Connect (or resume) this connector first.");
    const c = CONNECTORS[ig.kind];
    const log: { ref: string; status: "ok" | "failed" | "skipped"; message: string; external_id?: string }[] = [];
    if (c.category === "erp" || c.category === "procurement") {
      const inv = await rows<{ ref: string; po_number: string | null; total: string; zatca_status: string | null; vendor_code: string | null; customer: string | null; company: string }>(db,
        `select i.ref, i.po_number, i.total, i.zatca_status, cc.vendor_code, cc.oracle_customer_id customer, cc.name company from invoices i join client_companies cc on cc.id = i.client_company_id
         where i.status in ('issued','paid') and ($1::uuid is null or i.client_company_id = $1) order by i.ref`, [ig.client_company_id]);
      for (const i of inv) {
        const problems = [
          c.category === "procurement" && !i.po_number && "no PO number (the target matches invoices to POs)",
          c.category === "procurement" && !i.vendor_code && "client has no vendor code for RGS",
          c.category === "erp" && ig.kind.startsWith("oracle") && !i.customer && "no Oracle customer number",
          i.zatca_status && !["cleared", "reported"].includes(i.zatca_status) && `ZATCA status ${i.zatca_status}`,
        ].filter(Boolean) as string[];
        log.push(problems.length ? { ref: i.ref, status: "failed", message: problems.join("; ") } : { ref: i.ref, status: "ok", message: `${c.entity.replace(/s$/, "")} created for ${i.company} · SAR ${Number(i.total).toLocaleString("en-US")}`, external_id: extId(ig.kind, i.ref) });
      }
    } else if (c.category === "crm") {
      const ops = await rows<{ ref: string; title: string; stage: string; value: string }>(db, "select ref, title, stage, value from crm_opportunities order by ref");
      for (const o of ops) log.push(Number(o.value) > 0 ? { ref: o.ref, status: "ok", message: `${o.stage} · ${o.title}`, external_id: extId(ig.kind, o.ref) } : { ref: o.ref, status: "failed", message: "amount is required by the target" });
    } else if (c.category === "identity") {
      const ppl = await rows<{ email: string; full_name: string; role: string; status: string }>(db, "select email, full_name, role, status from profiles where ($1::uuid is null or client_company_id = $1) order by email", [ig.client_company_id]);
      for (const p of ppl) log.push(p.status === "disabled" ? { ref: p.email, status: "skipped", message: "disabled in OneSite: deprovisioned" } : { ref: p.email, status: "ok", message: `${p.full_name} · ${p.role}`, external_id: extId(ig.kind, p.email) });
    } else {
      for (const t of ["fact_metrics_daily", "dim_site", "dim_project", "fact_invoices", "fact_inspections", "fact_field_events"]) log.push({ ref: t, status: "ok", message: "dataset refreshed" });
    }
    const ok = log.filter((l) => l.status === "ok").length, failed = log.filter((l) => l.status === "failed").length;
    const run = await one<{ id: string }>(db, `insert into connector_runs (org_id, connector_id, entity, direction, records, ok, failed, log, finished_at, started_by) values ($1,$2,$3,$4,$5,$6,$7,$8, now(), $9) returning id`,
      [ig.org_id, ig.id, c.entity, c.direction, log.length, ok, failed, JSON.stringify(log), s.id]);
    await db.query("update connectors set last_sync_at = now(), status = case when $2 > 0 and $3 = 0 then 'error' else status end where id = $1", [ig.id, failed, ok]);
    return { runId: run!.id, records: log.length, ok, failed };
  });
}

/** Create a client company end to end: company, sites, people (invited), connectors for its level, and the first trust event. */
export async function onboardClient(s: Session, x: {
  name: string; nameAr?: string; cr?: string; vat?: string; vendorCode?: string; domain?: string; level: number;
  sites: { code: string; name: string; type: string; city: string; zone: string }[];
  people: { name: string; email: string; role: string }[];
  sso?: { protocol: string; issuer: string; metadata_url?: string; client_id?: string };
  branding?: { display_name?: string; accent?: string }; connectors: string[]; dsa: boolean; opportunityId?: string;
}) {
  const { createInvite } = await import("./identity");
  const company = await withUser(s, async (db) => {
    const c = await one<{ id: string }>(db,
      `insert into client_companies (org_id, name, name_ar, cr_number, vat_number, vendor_code, email_domain, trust_level, onboarding_status, sso, branding, dsa_signed_at, dsa_version, is_sample)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'in_progress',$9,$10,$11,$12,false) returning id`,
      [s.orgId, x.name, x.nameAr ?? null, x.cr ?? null, x.vat ?? null, x.vendorCode ?? null, x.domain ?? null, x.level, JSON.stringify(x.sso ?? {}), JSON.stringify(x.branding ?? {}),
        x.dsa ? new Date().toISOString() : null, x.dsa ? "DSA-2026.1" : null]);
    for (const site of x.sites) {
      await db.query("insert into sites (org_id, client_company_id, code, name, type, city, zone, camera_allowed) values ($1,$2,$3,$4,$5,$6,$7,$8)",
        [s.orgId, c!.id, site.code.toUpperCase(), site.name, site.type, site.city, site.zone, site.zone === "open"]);
    }
    for (const k of x.connectors.filter((k) => CONNECTORS[k])) {
      const d = CONNECTORS[k];
      await db.query("insert into connectors (org_id, client_company_id, kind, category, name, status, mapping, direction, config) values ($1,$2,$3,$4,$5,'sandbox',$6,$7,$8)",
        [s.orgId, c!.id, k, d.category, d.name, JSON.stringify(d.mapping), d.direction, JSON.stringify({ protocol: d.protocol, secret_ref: `vault://clients/${x.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/${k}` })]);
    }
    await db.query("insert into trust_events (org_id, client_company_id, from_level, to_level, reason, decided_by) values ($1,$2,0,$3,$4,$5)", [s.orgId, c!.id, x.level, "Onboarded", s.id]);
    if (x.opportunityId) await db.query("update crm_opportunities set client_company_id = $2, stage = 'won', probability = 100, updated_at = now() where id = $1", [x.opportunityId, c!.id]);
    return c!.id;
  });
  const invited: string[] = [];
  for (const p of x.people) {
    try { await createInvite(s, { email: p.email, fullName: p.name, role: p.role, clientCompanyId: company }); invited.push(p.email); }
    catch { /* duplicate or invalid address: reported in the result */ }
  }
  await withSystem((db) => db.query("update client_companies set onboarding_status = 'live' where id = $1", [company]));
  return { company, invited };
}

export async function setTrust(s: Session, companyId: string, to: number, reason: string) {
  if (!["admin", "ops_manager"].includes(s.role) && s.position !== "general_manager") throw new Error("Only the GM, operations managers or admins change a client's trust level.");
  if (to < 1 || to > 4) throw new Error("Choose a level from 1 to 4.");
  if (reason.trim().length < 10) throw new Error("Write the reason (at least 10 characters). It goes on the client's record.");
  return withUser(s, async (db) => {
    const c = await one<{ trust_level: number }>(db, "select trust_level from client_companies where id = $1", [companyId]);
    if (!c) throw new Error("Client not found.");
    const sig = await trustSignals(db, companyId);
    if (to > c.trust_level && sig && !sig.readyFor(to)) {
      const missing = (sig.needs[to] ?? []).filter((k) => !sig.checks.find((x) => x.key === k)!.ok).map((k) => sig.checks.find((x) => x.key === k)!.label);
      throw new Error(`Not ready for level ${to}: ${missing.join("; ")}.`);
    }
    await db.query("update client_companies set trust_level = $2, trust_since = now() where id = $1", [companyId, to]);
    await db.query("insert into trust_events (org_id, client_company_id, from_level, to_level, reason, evidence, decided_by) values ($1,$2,$3,$4,$5,$6,$7)",
      [s.orgId, companyId, c.trust_level, to, reason.trim(), JSON.stringify(sig?.checks ?? []), s.id]);
    return { from: c.trust_level, to };
  });
}
