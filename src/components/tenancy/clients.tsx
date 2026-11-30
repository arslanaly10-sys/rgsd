import type { ReactNode } from "react";
import Link from "next/link";
import { Card, Flash, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { one, rows, withUser } from "@/lib/db";
import { CONNECTORS, TRUST, trustSignals } from "@/lib/tenancy";
import { linkAction, onboardAction, trustAction } from "@/lib/actions/tenancy";

const input = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";
const date = (t: string | null) => (t ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

/** The four rungs, with the current one highlighted. */
export function Ladder({ level }: { level: number }) {
  return (
    <ol className="grid gap-2 md:grid-cols-4" aria-label="Trust ladder" data-ladder={level}>
      {TRUST.map((t) => (
        <li key={t.level} aria-current={t.level === level ? "step" : undefined}
          className={`rounded-xl border p-3 text-sm ${t.level === level ? "border-brand bg-brand-50" : t.level < level ? "border-line bg-panel" : "border-dashed border-line bg-canvas text-muted"}`}>
          <p className="flex items-center justify-between"><b>{t.level} · {t.name}</b>{t.level <= level ? <Pill tone={t.level === level ? "brand" : "green"}>{t.level === level ? "current" : "on"}</Pill> : <Pill>locked</Pill>}</p>
          <p className="mt-1 text-xs">{t.en}</p>
          <ul className="mt-2 grid gap-0.5 text-xs">{t.unlocks.map((u) => <li key={u}>{t.level <= level ? "✓" : "○"} {u}</li>)}</ul>
        </li>
      ))}
    </ol>
  );
}

export async function ClientsPage({ s, msg }: { s: Session; msg?: string }) {
  const list = await withUser(s, (db) => rows<{ id: string; name: string; trust_level: number; onboarding_status: string; trust_since: string; created_at: string; sites: number; projects: number; users: number; connectors: number; sso: boolean; dsa: boolean; pipeline: string }>(db,
    `select cc.id, cc.name, cc.trust_level, cc.onboarding_status, cc.trust_since, cc.created_at,
       (select count(*)::int from sites si where si.client_company_id = cc.id) sites, (select count(*)::int from projects p where p.client_company_id = cc.id) projects,
       (select count(*)::int from profiles pr where pr.client_company_id = cc.id) users, (select count(*)::int from connectors c where c.client_company_id = cc.id and c.status in ('sandbox','connected')) connectors,
       coalesce(cc.sso->>'issuer', '') <> '' sso, cc.dsa_signed_at is not null dsa,
       (select coalesce(sum(value * probability / 100.0), 0)::text from crm_opportunities o where o.client_company_id = cc.id and o.stage not in ('won','lost')) pipeline
     from client_companies cc order by cc.trust_level desc, cc.name`));
  const by = (l: number) => list.filter((c) => c.trust_level === l).length;
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Clients and trust" sub="Every client sits on a trust ladder. The higher the level, the more is shared and connected: from a pilot on the portal to SSO, ERP sync and agent-to-agent approvals."
        actions={<Link href="/ops/clients/new" className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white">Onboard a client</Link>} />
      <Flash msg={msg} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {TRUST.map((t) => <div key={t.level} className="rounded-xl border border-line bg-panel p-3"><p className="eyebrow">{t.level} · {t.name}</p><p className="mt-1 text-2xl font-semibold" data-level-count={t.level}>{by(t.level)}</p></div>)}
      </div>
      <Card title="Clients">
        <Table minWidth={980} head={["Client", "Level", "Since", "Sites", "Projects", "People", "Interlinks", "Weighted pipeline", "Status"]}>
          {list.map((c) => (
            <tr key={c.id} data-client={c.name}>
              <Td><Link href={`/ops/clients/${c.id}`} className="font-semibold text-brand-600 hover:underline">{c.name}</Link></Td>
              <Td><Pill tone={c.trust_level >= 4 ? "dark" : c.trust_level === 3 ? "green" : c.trust_level === 2 ? "brand" : "neutral"}>{c.trust_level} · {TRUST[c.trust_level - 1].name}</Pill></Td>
              <Td className="text-xs">{date(c.trust_since)}</Td><Td>{c.sites}</Td><Td>{c.projects}</Td><Td>{c.users}</Td>
              <Td className="text-xs">{[c.sso && "SSO", c.dsa && "DSA", c.connectors && `${c.connectors} connector(s)`].filter(Boolean).join(" · ") || "—"}</Td>
              <Td className="tabular-nums">SAR {Math.round(Number(c.pipeline)).toLocaleString("en-US")}</Td>
              <Td><Pill tone={c.onboarding_status === "live" ? "green" : "yellow"}>{c.onboarding_status.replace("_", " ")}</Pill></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

export async function ClientDetailPage({ s, id, msg }: { s: Session; id: string; msg?: string }) {
  const d = await withUser(s, async (db) => {
    const c = await one<{ id: string; name: string; name_ar: string | null; cr_number: string | null; vat_number: string | null; vendor_code: string | null; oracle_customer_id: string | null; email_domain: string | null; trust_level: number; trust_since: string; sso: Record<string, string | boolean | null>; branding: Record<string, string>; dsa_signed_at: string | null; dsa_version: string | null }>(db, "select * from client_companies where id = $1", [id]);
    if (!c) return null;
    return {
      c, signals: await trustSignals(db, id),
      events: await rows<{ from_level: number; to_level: number; reason: string; created_at: string; by: string | null }>(db, "select te.from_level, te.to_level, te.reason, te.created_at, p.full_name by from trust_events te left join profiles p on p.id = te.decided_by where te.client_company_id = $1 order by te.created_at desc", [id]),
      connectors: await rows<{ id: string; name: string; kind: string; status: string; last_sync_at: string | null }>(db, "select id, name, kind, status, last_sync_at from connectors where client_company_id = $1 order by name", [id]),
      sites: await rows<{ code: string; name: string; zone: string }>(db, "select code, name, zone from sites where client_company_id = $1 order by code", [id]),
    };
  });
  if (!d) return <p>Client not found.</p>;
  const { c, signals: sig } = d;
  const next = Math.min(4, c.trust_level + 1);
  const canChange = ["admin", "ops_manager"].includes(s.role) || s.position === "general_manager";
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title={c.name} sub={`Level ${c.trust_level} · ${TRUST[c.trust_level - 1].name} since ${date(c.trust_since)}`} actions={<Link href="/ops/clients" className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm">← Clients</Link>} />
      <Flash msg={msg} />
      <Ladder level={c.trust_level} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={c.trust_level < 4 ? `Evidence for level ${next} · ${TRUST[next - 1].name}` : "Evidence"} id="evidence">
          <ul className="grid gap-1.5 text-sm">
            {sig?.checks.map((k) => {
              const needed = (sig.needs[next] ?? []).includes(k.key);
              return <li key={k.key} data-check={k.key} data-ok={k.ok} className={`flex items-start gap-2 ${needed ? "" : "opacity-60"}`}><span className={k.ok ? "text-tag-green" : "text-tag-red"}>{k.ok ? "✓" : "✗"}</span><span className="flex-1">{k.label}{needed && c.trust_level < 4 && <span className="text-xs text-muted"> · needed</span>}<br /><span className="text-xs text-muted">{k.detail}</span></span></li>;
            })}
          </ul>
          <p className="mt-3 text-sm">Evidence supports level <b data-recommended>{sig?.recommended}</b>.</p>
          {canChange && (
            <form action={trustAction} className="mt-3 grid gap-2 rounded-lg bg-canvas p-3 text-sm">
              <input type="hidden" name="company" value={c.id} />
              <div className="flex flex-wrap items-center gap-2"><span>Move to level</span>
                <select name="to" defaultValue={next} className={input}>{TRUST.map((t) => <option key={t.level} value={t.level}>{t.level} · {t.name}</option>)}</select></div>
              <textarea name="reason" required minLength={10} rows={2} placeholder="Reason (goes on the client's record), e.g. framework agreement signed" className={input} />
              <button className="justify-self-start rounded-lg bg-ink px-3 py-1.5 font-semibold text-white">Change level</button>
              <p className="text-xs text-muted">Raising a level needs the evidence above. Lowering it is always allowed and switches off the interlinks of the higher levels.</p>
            </form>
          )}
        </Card>
        <Card title="Interlinks">
          <div className="grid gap-4 text-sm">
            <section>
              <h3 className="eyebrow mb-1">Data-sharing agreement</h3>
              {c.dsa_signed_at ? <p>Signed {date(c.dsa_signed_at)} · <Mono>{c.dsa_version}</Mono></p> : <form action={linkAction} className="flex items-center gap-2"><input type="hidden" name="company" value={c.id} /><input type="hidden" name="what" value="dsa" /><span className="text-muted">Not signed.</span><button className="rounded border border-line px-2 py-1 text-xs font-semibold">Record signed DSA</button></form>}
            </section>
            <section>
              <h3 className="eyebrow mb-1">Single sign-on {c.trust_level < 3 && "· opens at level 3"}</h3>
              {c.sso?.issuer && <p className="mb-1"><Pill tone="green">{String(c.sso.protocol).toUpperCase()}</Pill> {String(c.sso.provider ?? "")} · <span className="break-all font-mono text-xs">{String(c.sso.issuer)}</span>{c.sso.enforced ? " · enforced" : ""}</p>}
              {c.trust_level >= 3 && (
                <form action={linkAction} className="grid gap-1.5 md:grid-cols-2" data-sso-form>
                  <input type="hidden" name="company" value={c.id} /><input type="hidden" name="what" value="sso" />
                  <select name="protocol" defaultValue={String(c.sso?.protocol ?? "saml")} className={input}><option value="saml">SAML 2.0</option><option value="oidc">OpenID Connect</option></select>
                  <input name="provider" defaultValue={String(c.sso?.provider ?? "")} placeholder="Provider (Entra ID, Okta, PingFederate…)" className={input} />
                  <input name="issuer" defaultValue={String(c.sso?.issuer ?? "")} placeholder="Issuer / entity ID (https://…)" className={`${input} md:col-span-2`} />
                  <input name="metadata" defaultValue={String(c.sso?.metadata_url ?? "")} placeholder="Metadata URL (SAML) or discovery URL (OIDC)" className={`${input} md:col-span-2`} />
                  <input name="client_id" defaultValue={String(c.sso?.client_id ?? "")} placeholder="Client ID (OIDC)" className={input} />
                  <input name="domain" defaultValue={c.email_domain ?? ""} placeholder="Email domain, e.g. aramco.com" className={input} />
                  <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" name="enforced" value="1" defaultChecked={Boolean(c.sso?.enforced)} /> Enforce: no email codes for this domain</label>
                  <button className="justify-self-start rounded-lg bg-ink px-3 py-1.5 text-xs font-semibold text-white">Save SSO</button>
                </form>
              )}
              <p className="mt-1 text-xs text-muted">The client secret or signing certificate goes into the vault, never this form.</p>
            </section>
            <section>
              <h3 className="eyebrow mb-1">Connectors</h3>
              {d.connectors.length ? <ul className="grid gap-1">{d.connectors.map((x) => <li key={x.id} className="flex items-center gap-2"><Pill tone={x.status === "connected" ? "green" : x.status === "sandbox" ? "brand" : x.status === "error" ? "red" : "neutral"}>{x.status}</Pill>{x.name}<span className="text-xs text-muted">· last sync {date(x.last_sync_at)}</span></li>)}</ul> : <p className="text-muted">None{c.trust_level < 3 ? " (ERP and procurement sync open at level 3)" : ""}.</p>}
              <Link href="/ops/integrations" className="text-xs font-semibold text-brand-600">Manage connectors →</Link>
            </section>
            {c.trust_level >= 4 && (
              <section>
                <h3 className="eyebrow mb-1">Co-branded portal</h3>
                <form action={linkAction} className="flex flex-wrap gap-1.5"><input type="hidden" name="company" value={c.id} /><input type="hidden" name="what" value="brand" />
                  <input name="display_name" defaultValue={c.branding?.display_name ?? ""} placeholder="Portal name" className={input} />
                  <input name="logo_text" defaultValue={c.branding?.logo_text ?? ""} placeholder="Logo text" className={input} />
                  <input name="accent" defaultValue={c.branding?.accent ?? ""} placeholder="#00843D" className={`${input} w-24 font-mono`} />
                  <button className="rounded-lg bg-ink px-3 py-1.5 text-xs font-semibold text-white">Save</button></form>
              </section>
            )}
          </div>
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Company record">
          <dl className="grid grid-cols-[10rem_1fr] gap-1 text-sm">
            <dt className="text-muted">Arabic name</dt><dd>{c.name_ar ?? "—"}</dd><dt className="text-muted">CR</dt><dd><Mono>{c.cr_number ?? "—"}</Mono></dd><dt className="text-muted">VAT</dt><dd><Mono>{c.vat_number ?? "—"}</Mono></dd>
            <dt className="text-muted">RGS vendor code</dt><dd><Mono>{c.vendor_code ?? "—"}</Mono></dd><dt className="text-muted">Oracle customer</dt><dd><Mono>{c.oracle_customer_id ?? "—"}</Mono></dd>
            <dt className="text-muted">Sites</dt><dd>{d.sites.map((x) => `${x.code}${x.zone !== "open" ? ` (${x.zone})` : ""}`).join(", ") || "—"}</dd>
          </dl>
        </Card>
        <Card title="Trust history">
          <ol className="grid gap-2 text-sm" data-history>
            {d.events.map((e, i) => <li key={i} className="flex gap-3"><span className="w-24 shrink-0 text-xs text-muted">{date(e.created_at)}</span><span><b>{e.from_level ? `${e.from_level} → ${e.to_level}` : `Started at ${e.to_level}`}</b> · {e.reason}{e.by && <span className="text-xs text-muted"> · {e.by}</span>}</span></li>)}
          </ol>
        </Card>
      </div>
    </div>
  );
}

export async function NewClientPage({ s, opportunity, msg }: { s: Session; opportunity?: string; msg?: string }) {
  const opp = opportunity ? await withUser(s, (db) => one<{ id: string; ref: string; account_name: string; title: string }>(db, "select id, ref, account_name, title from crm_opportunities where id = $1", [opportunity])) : null;
  const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
    <Card title={`${n} · ${title}`}><div className="grid gap-2 text-sm">{children}</div></Card>
  );
  const levelConnectors = Object.entries(CONNECTORS).filter(([, c]) => c.category !== "crm");
  return (
    <div className="grid gap-4" dir="ltr" lang="en">
      <PageHeader title="Onboard a client" sub={opp ? `From won opportunity ${opp.ref}: ${opp.title}` : "Company, people, sites, level of trust and interlinks: one pass, live at the end."} actions={<Link href="/ops/clients" className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm">Cancel</Link>} />
      <Flash msg={msg} />
      <form action={onboardAction} className="grid gap-4" data-wizard>
        {opp && <input type="hidden" name="opportunity" value={opp.id} />}
        <Step n={1} title="Company and compliance">
          <div className="grid gap-2 md:grid-cols-3">
            <input name="name" required defaultValue={opp?.account_name.replace(/ \(prospect, sample\)/, "") ?? ""} placeholder="Legal name" aria-label="Legal name" className={`${input} md:col-span-2`} />
            <input name="name_ar" placeholder="الاسم بالعربية" aria-label="Arabic name" dir="rtl" className={input} />
            <input name="cr" placeholder="CR number" aria-label="CR number" className={input} /><input name="vat" placeholder="VAT number (15 digits)" aria-label="VAT number" className={input} />
            <input name="vendor" placeholder="RGS vendor code in their ERP" aria-label="Vendor code" className={input} />
            <input name="domain" placeholder="Email domain, e.g. satorp.com" aria-label="Email domain" className={input} />
          </div>
        </Step>
        <Step n={2} title="Sites">
          {[0, 1, 2].map((i) => (
            <div key={i} className="grid gap-2 md:grid-cols-[5rem_1fr_9rem_8rem_8rem]">
              <input name={`site_code_${i}`} maxLength={3} placeholder="CODE" aria-label={`Site ${i + 1} code`} className={`${input} font-mono uppercase`} />
              <input name={`site_name_${i}`} placeholder={i === 0 ? "Site name" : "Another site (optional)"} aria-label={`Site ${i + 1} name`} className={input} />
              <select name={`site_type_${i}`} aria-label={`Site ${i + 1} type`} className={input}>{["petrochemical", "offshore", "industrial", "marine", "high_rise", "infrastructure", "entertainment"].map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}</select>
              <input name={`site_city_${i}`} placeholder="City" aria-label={`Site ${i + 1} city`} className={input} />
              <select name={`site_zone_${i}`} aria-label={`Site ${i + 1} zone`} className={input}><option value="open">Open</option><option value="hazardous">Hazardous</option><option value="restricted">Restricted (no camera)</option></select>
            </div>
          ))}
        </Step>
        <Step n={3} title="People (invited by email)">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="grid gap-2 md:grid-cols-3">
              <input name={`p_name_${i}`} placeholder="Full name" aria-label={`Person ${i + 1} name`} className={input} />
              <input name={`p_email_${i}`} type="email" placeholder="Work email" aria-label={`Person ${i + 1} email`} className={input} />
              <select name={`p_role_${i}`} defaultValue={["client_admin", "client_user", "client_hse", "client_finance"][i]} aria-label={`Person ${i + 1} role`} className={input}>
                <option value="client_admin">Client PM / admin (approves)</option><option value="client_user">Requester</option><option value="client_consultant">Consultant / inspector</option><option value="client_hse">HSE</option><option value="client_finance">Finance / procurement</option><option value="client_viewer">Executive (view only)</option>
              </select>
            </div>
          ))}
        </Step>
        <Step n={4} title="Trust level and data sharing">
          <div className="grid gap-2 md:grid-cols-4">
            {[1, 2, 3, 4].map((l) => {
              const t = TRUST[l - 1];
              return (
              <label key={l} className="flex cursor-pointer gap-2 rounded-xl border border-line p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-50">
                <input type="radio" name="level" value={l} defaultChecked={l === 1} className="mt-1" />
                <span><b>{l} · {t.name}</b><br /><span className="text-xs text-muted">{t.en}</span></span>
              </label>
              );
            })}
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" name="dsa" value="1" /> Data-sharing agreement signed (required from level 3)</label>
        </Step>
        <Step n={5} title="Single sign-on (level 3+)">
          <div className="grid gap-2 md:grid-cols-4">
            <select name="sso_protocol" aria-label="SSO protocol" className={input}><option value="saml">SAML 2.0</option><option value="oidc">OpenID Connect</option></select>
            <input name="sso_issuer" placeholder="Issuer (https://…)" aria-label="SSO issuer" className={`${input} md:col-span-3`} />
            <input name="sso_metadata" placeholder="Metadata / discovery URL" aria-label="SSO metadata" className={`${input} md:col-span-3`} />
            <input name="sso_client_id" placeholder="Client ID (OIDC)" aria-label="SSO client id" className={input} />
          </div>
        </Step>
        <Step n={6} title="Connectors (level 3+) and branding (level 4)">
          <div className="grid gap-1.5 md:grid-cols-3">
            {levelConnectors.map(([k, c]) => <label key={k} className="flex items-start gap-2"><input type="checkbox" name="connector" value={k} className="mt-1" /><span>{c.name}<br /><span className="text-xs text-muted">{c.category} · {c.protocol}</span></span></label>)}
          </div>
          <div className="mt-2 grid gap-2 md:grid-cols-3">
            <input name="brand_name" placeholder="Co-branded portal name (level 4)" aria-label="Portal name" className={`${input} md:col-span-2`} />
            <input name="brand_accent" placeholder="#00843D" aria-label="Accent colour" className={`${input} font-mono`} />
          </div>
        </Step>
        <div className="flex items-center gap-3"><button className="rounded-lg bg-brand px-5 py-2.5 font-semibold text-white">Onboard and go live</button><span className="text-xs text-muted">Creates the company, sites, invitations, connectors (sandbox) and the first entry in its trust history.</span></div>
      </form>
    </div>
  );
}

/** The client's own view: where they are on the ladder, what is on, what comes next. */
export async function ClientTrustPage({ s, locked }: { s: Session; locked?: string }) {
  const d = await withUser(s, async (db) => ({
    c: await one<{ name: string; trust_level: number; trust_since: string; sso: Record<string, string | boolean>; dsa_signed_at: string | null }>(db, "select name, trust_level, trust_since, sso, dsa_signed_at from client_companies where id = $1", [s.clientCompanyId]),
    events: await rows<{ from_level: number; to_level: number; reason: string; created_at: string }>(db, "select from_level, to_level, reason, created_at from trust_events where client_company_id = $1 order by created_at desc", [s.clientCompanyId]),
    connectors: await rows<{ name: string; status: string; last_sync_at: string | null }>(db, "select name, status, last_sync_at from connectors where client_company_id = $1 order by name", [s.clientCompanyId]),
  }));
  if (!d.c) return null;
  const lvl = d.c.trust_level;
  const next = TRUST[lvl];
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Our link with RGS" sub={`${d.c.name} · level ${lvl}, ${TRUST[lvl - 1].name}, since ${date(d.c.trust_since)}`} />
      {locked && <p role="status" className="rounded-lg bg-tag-yellow-bg p-3 text-sm text-tag-yellow">That feature opens at a higher level of integration. Your RGS account manager can walk you through what it needs.</p>}
      <Ladder level={lvl} />
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Connected now">
          <ul className="grid gap-1 text-sm">
            <li>{d.c.sso?.issuer ? "✓" : "○"} Single sign-on {d.c.sso?.issuer ? `(${String(d.c.sso.provider ?? d.c.sso.protocol)})` : ""}</li>
            <li>{d.c.dsa_signed_at ? "✓" : "○"} Data-sharing agreement</li>
            {d.connectors.map((x) => <li key={x.name}>{x.status === "connected" ? "✓" : "○"} {x.name} <span className="text-xs text-muted">· {x.status}</span></li>)}
          </ul>
        </Card>
        <Card title={next ? `What level ${next.level} adds` : "Highest level"}>{next ? <><ul className="grid gap-1 text-sm">{next.unlocks.map((u) => <li key={u}>○ {u}</li>)}</ul><p className="mt-2 text-xs text-muted">Usually needs: {TRUST[lvl - 1].next.join("; ")}.</p></> : <p className="text-sm">All interlinks are available to you.</p>}</Card>
        <Card title="History"><ol className="grid gap-1.5 text-sm">{d.events.map((e, i) => <li key={i}><span className="text-xs text-muted">{date(e.created_at)}</span> · {e.reason}</li>)}</ol></Card>
      </div>
    </div>
  );
}
