"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { one, withUser } from "@/lib/db";
import { CONNECTORS, onboardClient, runSync, setTrust } from "@/lib/tenancy";
import { CLIENT_ROLES } from "@/lib/roles";

const go = (path: string, msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const MANAGE = ["admin", "ops_manager", "estimator"];

export async function onboardAction(fd: FormData) {
  const s = await requireSession("staff");
  if (!MANAGE.includes(s.role)) go("/ops/clients", "err:Only admins, managers and business development can onboard clients.");
  const name = str(fd, "name");
  if (name.length < 3) go("/ops/clients/new", "err:Enter the company's legal name.");
  const level = Math.min(4, Math.max(1, Number(fd.get("level")) || 1));
  const sites = [0, 1, 2].map((i) => ({ code: str(fd, `site_code_${i}`), name: str(fd, `site_name_${i}`), type: str(fd, `site_type_${i}`) || "industrial", city: str(fd, `site_city_${i}`), zone: str(fd, `site_zone_${i}`) || "open" }))
    .filter((x) => /^[A-Za-z]{3}$/.test(x.code) && x.name);
  const people = [0, 1, 2, 3].map((i) => ({ name: str(fd, `p_name_${i}`), email: str(fd, `p_email_${i}`), role: str(fd, `p_role_${i}`) }))
    .filter((p) => p.name && p.email && (CLIENT_ROLES as readonly string[]).includes(p.role));
  const sso = str(fd, "sso_issuer") ? { protocol: str(fd, "sso_protocol") || "saml", issuer: str(fd, "sso_issuer"), metadata_url: str(fd, "sso_metadata") || undefined, client_id: str(fd, "sso_client_id") || undefined } : undefined;
  if (sso && level < 3) go("/ops/clients/new", "err:Single sign-on opens at level 3 (Integrated). Raise the level or leave SSO empty.");
  let r: Awaited<ReturnType<typeof onboardClient>>;
  try {
    r = await onboardClient(s, {
      name, nameAr: str(fd, "name_ar") || undefined, cr: str(fd, "cr") || undefined, vat: str(fd, "vat") || undefined, vendorCode: str(fd, "vendor") || undefined, domain: str(fd, "domain") || undefined,
      level, sites, people, sso, branding: level >= 4 && str(fd, "brand_name") ? { display_name: str(fd, "brand_name"), accent: str(fd, "brand_accent") || undefined } : undefined,
      connectors: level >= 3 ? fd.getAll("connector").map(String).filter((k) => CONNECTORS[k]) : [], dsa: fd.get("dsa") === "1",
      opportunityId: str(fd, "opportunity") || undefined,
    });
  } catch (e) {
    const m = (e as Error).message;
    go("/ops/clients/new", `err:${/duplicate key.*sites/.test(m) ? "A site code is already in use. Pick another three-letter code." : m.slice(0, 160)}`);
  }
  revalidatePath("/ops/clients");
  go(`/ops/clients/${r!.company}`, `ok:${name} is live at level ${level} with ${sites.length} site(s). ${r!.invited.length ? `Invitations sent to ${r!.invited.length} people.` : people.length ? "An admin sends the invitations (only admins can invite)." : ""}`);
}

export async function trustAction(fd: FormData) {
  const s = await requireSession("staff");
  const id = str(fd, "company");
  let msg: string;
  try {
    const r = await setTrust(s, id, Number(fd.get("to")), str(fd, "reason"));
    msg = `ok:Trust level ${r.from} → ${r.to}. Interlinks updated.`;
  } catch (e) { msg = `err:${(e as Error).message}`; }
  revalidatePath(`/ops/clients/${id}`);
  go(`/ops/clients/${id}`, msg);
}

export async function linkAction(fd: FormData) {
  const s = await requireSession("staff");
  if (!MANAGE.includes(s.role)) go("/ops/clients", "err:Not allowed.");
  const id = str(fd, "company");
  const c = await withUser(s, (db) => one<{ trust_level: number }>(db, "select trust_level from client_companies where id = $1", [id]));
  if (!c) go("/ops/clients", "err:Client not found.");
  const what = str(fd, "what");
  if (what === "sso") {
    if (c!.trust_level < 3) go(`/ops/clients/${id}`, "err:Single sign-on opens at level 3.");
    const issuer = str(fd, "issuer");
    if (!/^https:\/\//.test(issuer)) go(`/ops/clients/${id}`, "err:The issuer must be an https URL from the client's identity provider.");
    await withUser(s, (db) => db.query("update client_companies set sso = $2, email_domain = coalesce(nullif($3, ''), email_domain) where id = $1",
      [id, JSON.stringify({ protocol: str(fd, "protocol") || "saml", issuer, metadata_url: str(fd, "metadata") || null, client_id: str(fd, "client_id") || null, provider: str(fd, "provider") || null, enforced: fd.get("enforced") === "1" }), str(fd, "domain")]));
    go(`/ops/clients/${id}`, "ok:Single sign-on saved. People from that domain are sent to their own sign-in page.");
  }
  if (what === "dsa") {
    await withUser(s, (db) => db.query("update client_companies set dsa_signed_at = now(), dsa_version = 'DSA-2026.1' where id = $1", [id]));
    go(`/ops/clients/${id}`, "ok:Data-sharing agreement recorded (DSA-2026.1).");
  }
  if (what === "brand") {
    if (c!.trust_level < 4) go(`/ops/clients/${id}`, "err:Co-branding opens at level 4.");
    const accent = str(fd, "accent");
    await withUser(s, (db) => db.query("update client_companies set branding = $2 where id = $1", [id, JSON.stringify({ display_name: str(fd, "display_name"), accent: /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : undefined, logo_text: str(fd, "logo_text") || undefined })]));
    go(`/ops/clients/${id}`, "ok:Portal branding saved.");
  }
  go(`/ops/clients/${id}`, "err:Unknown change.");
}

export async function crmAction(fd: FormData) {
  const s = await requireSession("staff");
  assertCanAct(s);
  const op = str(fd, "op");
  if (op === "create") {
    const title = str(fd, "title"), account = str(fd, "account");
    if (title.length < 4 || account.length < 2) go("/ops/crm", "err:Enter the account and what the opportunity is.");
    await withUser(s, async (db) => {
      const n = await one<{ n: number }>(db, "select count(*)::int + 1 n from crm_opportunities");
      const ref = `OP-26-${String(n!.n).padStart(3, "0")}`;
      const r = await one<{ id: string }>(db, `insert into crm_opportunities (org_id, ref, account_name, title, stage, value, probability, service_lines, source, close_date, owner_id, next_step, tender_ref)
        values ($1,$2,$3,$4,'lead',$5,10,$6,$7,$8,$9,$10,$11) returning id`,
        [s.orgId, ref, account, title, Number(fd.get("value")) || 0, fd.getAll("lines").map(String), str(fd, "source") || "inbound", str(fd, "close") || null, s.id, str(fd, "next") || null, str(fd, "tender") || null]);
      await db.query("insert into crm_activities (org_id, opportunity_id, kind, body, by_id) values ($1,$2,'note','Created',$3)", [s.orgId, r!.id, s.id]);
    });
    revalidatePath("/ops/crm");
    go("/ops/crm", `ok:Opportunity added for ${account}.`);
  }
  const id = str(fd, "id");
  const PROB: Record<string, number> = { lead: 10, qualified: 25, tender: 40, submitted: 50, negotiation: 70, won: 100, lost: 0 };
  const stage = str(fd, "stage");
  if (!(stage in PROB)) go("/ops/crm", "err:Unknown stage.");
  const o = await withUser(s, async (db) => {
    const cur = await one<{ ref: string; stage: string; client_company_id: string | null }>(db, "select ref, stage, client_company_id from crm_opportunities where id = $1", [id]);
    if (!cur) return null;
    await db.query("update crm_opportunities set stage = $2, probability = $3, lost_reason = $4, updated_at = now() where id = $1", [id, stage, PROB[stage], stage === "lost" ? str(fd, "reason") || "Not given" : null]);
    await db.query("insert into crm_activities (org_id, opportunity_id, kind, body, by_id) values ($1,$2,'stage_change',$3,$4)", [s.orgId, id, `${cur.stage} → ${stage}`, s.id]);
    return cur;
  });
  if (!o) go("/ops/crm", "err:Opportunity not found.");
  revalidatePath("/ops/crm");
  if (stage === "won" && !o!.client_company_id) go(`/ops/clients/new?opportunity=${id}`, `ok:${o!.ref} won. Onboard the new client.`);
  go("/ops/crm", `ok:${o!.ref} moved to ${stage}.`);
}

export async function connectorAction(fd: FormData) {
  const s = await requireSession("staff");
  if (!MANAGE.includes(s.role) && s.role !== "finance") go("/ops/integrations", "err:Not allowed.");
  const id = str(fd, "id"), op = str(fd, "op");
  if (op === "sync") {
    let r: Awaited<ReturnType<typeof runSync>> | null = null, err = "";
    try { r = await runSync(s, id); } catch (e) { err = (e as Error).message; }
    revalidatePath("/ops/integrations");
    if (!r) go("/ops/integrations", `err:${err}`);
    go(`/ops/integrations?run=${r!.runId}`, `${r!.failed ? "err" : "ok"}:Sync finished: ${r!.ok} of ${r!.records} record(s) accepted${r!.failed ? `, ${r!.failed} need fixing in OneSite first` : ""}.`);
  }
  const status = op === "connect" ? "sandbox" : op === "live" ? "connected" : op === "pause" ? "paused" : "not_connected";
  await withUser(s, (db) => db.query("update connectors set status = $2 where id = $1", [id, status]));
  revalidatePath("/ops/integrations");
  go("/ops/integrations", `ok:${op === "connect" ? "Connected to the sandbox. Credentials stay in the vault; only their name is stored here." : op === "live" ? "Switched to production." : op === "pause" ? "Paused." : "Disconnected."}`);
}
