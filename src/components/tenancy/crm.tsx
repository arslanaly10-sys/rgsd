import Link from "next/link";
import { Card, Flash, Kpi, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { rows, withUser } from "@/lib/db";
import { CONNECTORS } from "@/lib/tenancy";
import { connectorAction, crmAction } from "@/lib/actions/tenancy";
import { sar } from "@/components/command/format";

const STAGES = ["lead", "qualified", "tender", "submitted", "negotiation", "won", "lost"] as const;
const SOURCE: Record<string, string> = { aramco_ariba: "Aramco Ariba event", etimad: "Etimad", tender_portal: "Tender portal", referral: "Referral", inbound: "Inbound", existing_client: "Existing client" };
const input = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";

export async function CrmPage({ s, msg }: { s: Session; msg?: string }) {
  const d = await withUser(s, async (db) => ({
    ops: await rows<{ id: string; ref: string; account_name: string; title: string; stage: string; value: string; probability: number; service_lines: string[]; source: string; close_date: string | null; next_step: string | null; owner: string | null; client_company_id: string | null; external_ids: Record<string, string>; tender_ref: string | null; lost_reason: string | null }>(db,
      "select o.*, o.close_date::text, p.full_name owner from crm_opportunities o left join profiles p on p.id = o.owner_id order by o.close_date nulls last"),
    crm: await rows<{ name: string; status: string; last_sync_at: string | null }>(db, "select name, status, last_sync_at from connectors where category = 'crm' and client_company_id is null order by status = 'connected' desc, status = 'sandbox' desc"),
  }));
  const open = d.ops.filter((o) => !["won", "lost"].includes(o.stage));
  const won = d.ops.filter((o) => o.stage === "won"), lost = d.ops.filter((o) => o.stage === "lost");
  const total = open.reduce((a, o) => a + Number(o.value), 0), weighted = open.reduce((a, o) => a + (Number(o.value) * o.probability) / 100, 0);
  const winRate = won.length + lost.length ? won.length / (won.length + lost.length) : 0;
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Pipeline" sub={`Built-in CRM. Syncs both ways with ${d.crm.filter((c) => c.status !== "not_connected").map((c) => c.name).join(", ") || "your CRM"} when connected; won work becomes a client in one step.`} />
      <Flash msg={msg} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Open pipeline" value={sar(total)} hint={`${open.length} opportunities`} />
        <Kpi label="Weighted" value={sar(weighted)} hint="value × probability" tone="brand" />
        <Kpi label="Win rate" value={`${Math.round(winRate * 100)}%`} hint={`${won.length} won · ${lost.length} lost`} />
        <Kpi label="Closing in 30 days" value={open.filter((o) => o.close_date && new Date(o.close_date).getTime() - Date.now() < 30 * 864e5).length} />
      </div>
      <div className="grid gap-3 overflow-x-auto md:grid-cols-5" aria-label="Pipeline board">
        {STAGES.slice(0, 5).map((st) => {
          const list = open.filter((o) => o.stage === st);
          return (
            <section key={st} className="min-w-52 rounded-xl bg-canvas p-2" data-stage={st}>
              <h2 className="eyebrow mb-2 flex justify-between px-1"><span>{st}</span><span>{sar(list.reduce((a, o) => a + Number(o.value), 0))}</span></h2>
              <ul className="grid gap-2">
                {list.map((o) => (
                  <li key={o.id} className="rounded-lg border border-line bg-panel p-2 text-xs" data-opp={o.ref}>
                    <p className="flex justify-between"><Mono>{o.ref}</Mono><b>{sar(Number(o.value))}</b></p>
                    <p className="mt-0.5 font-semibold">{o.account_name}</p>
                    <p>{o.title}</p>
                    <p className="mt-1 text-muted">{SOURCE[o.source]}{o.tender_ref && ` · ${o.tender_ref}`} · {o.probability}%</p>
                    {o.next_step && <p className="mt-1">Next: {o.next_step}</p>}
                    <form action={crmAction} className="mt-2 flex gap-1"><input type="hidden" name="id" value={o.id} /><input type="hidden" name="op" value="stage" />
                      <select name="stage" defaultValue={STAGES[STAGES.indexOf(st) + 1]} aria-label={`Move ${o.ref}`} className="min-w-0 flex-1 rounded border border-line bg-panel px-1 py-0.5">{STAGES.map((x) => <option key={x} value={x}>{x}</option>)}</select>
                      <button className="rounded bg-ink px-2 py-0.5 font-semibold text-white">Move</button></form>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card title="Closed">
          <Table minWidth={640} head={["Ref", "Account", "Value", "Result", "Client record"]}>
            {[...won, ...lost].map((o) => (
              <tr key={o.id}><Td><Mono>{o.ref}</Mono></Td><Td>{o.account_name}<br /><span className="text-xs text-muted">{o.title}</span></Td><Td>{sar(Number(o.value))}</Td>
                <Td>{o.stage === "won" ? <Pill tone="green">won</Pill> : <><Pill tone="red">lost</Pill> <span className="text-xs text-muted">{o.lost_reason}</span></>}</Td>
                <Td>{o.client_company_id ? <Link href={`/ops/clients/${o.client_company_id}`} className="text-xs font-semibold text-brand-600">Open client →</Link> : o.stage === "won" ? <Link href={`/ops/clients/new?opportunity=${o.id}`} className="text-xs font-semibold text-brand-600" data-convert={o.ref}>Onboard as client →</Link> : "—"}</Td></tr>
            ))}
          </Table>
        </Card>
        <Card title="New opportunity">
          <form action={crmAction} className="grid gap-2 text-sm">
            <input type="hidden" name="op" value="create" />
            <input name="account" required placeholder="Account (company)" aria-label="Account" className={input} />
            <input name="title" required placeholder="What (scope)" aria-label="Title" className={input} />
            <div className="grid grid-cols-2 gap-2"><input name="value" type="number" min="0" step="1000" placeholder="Value (SAR)" aria-label="Value" className={input} /><input name="close" type="date" aria-label="Expected close" className={input} /></div>
            <div className="grid grid-cols-2 gap-2"><select name="source" aria-label="Source" className={input}>{Object.entries(SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><input name="tender" placeholder="Tender / RFQ no." aria-label="Tender ref" className={input} /></div>
            <div className="flex gap-3 text-xs">{["scaffolding", "waterproofing", "insulation"].map((l) => <label key={l} className="flex items-center gap-1"><input type="checkbox" name="lines" value={l} /> {l}</label>)}</div>
            <input name="next" placeholder="Next step" aria-label="Next step" className={input} />
            <button className="justify-self-start rounded-lg bg-ink px-3 py-1.5 font-semibold text-white">Add</button>
          </form>
        </Card>
      </div>
    </div>
  );
}

const CAT: Record<string, string> = { erp: "ERP", procurement: "Procurement networks", crm: "CRM", identity: "Identity and SSO", analytics: "Analytics" };

export async function ConnectorsPage({ s, run, msg }: { s: Session; run?: string; msg?: string }) {
  const d = await withUser(s, async (db) => ({
    list: await rows<{ id: string; kind: string; category: string; name: string; status: string; config: Record<string, string>; mapping: { onesite: string; external: string; transform?: string }[]; direction: string; last_sync_at: string | null; client: string | null; runs: number }>(db,
      `select c.*, cc.name client, (select count(*)::int from connector_runs r where r.connector_id = c.id) runs from connectors c left join client_companies cc on cc.id = c.client_company_id order by c.category, cc.name nulls first, c.name`),
    runs: await rows<{ id: string; name: string; client: string | null; entity: string; records: number; ok: number; failed: number; started_at: string; log: { ref: string; status: string; message: string; external_id?: string }[] }>(db,
      "select r.id, c.name, cc.name client, r.entity, r.records, r.ok, r.failed, r.started_at, r.log from connector_runs r join connectors c on c.id = r.connector_id left join client_companies cc on cc.id = c.client_company_id order by r.started_at desc limit 12"),
  }));
  const sel = d.runs.find((r) => r.id === run);
  const tone = (st: string) => (st === "connected" ? "green" : st === "sandbox" ? "brand" : st === "error" ? "red" : st === "paused" ? "yellow" : "neutral") as "green";
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Integrations" sub="ERP, procurement networks, CRM, identity and analytics. Field mappings and validation run for real against OneSite data; transport runs in a sandbox until each system's owner issues credentials (kept in the vault, never in this database)." />
      <Flash msg={msg} />
      {Object.entries(CAT).map(([cat, label]) => {
        const list = d.list.filter((c) => c.category === cat);
        if (!list.length) return null;
        return (
          <Card key={cat} title={label}>
            <div className="grid gap-3 lg:grid-cols-2">
              {list.map((c) => ({ ...c, mapping: c.mapping?.length ? c.mapping : CONNECTORS[c.kind]?.mapping ?? [] })).map((c) => (
                <div key={c.id} className="rounded-xl border border-line p-3 text-sm" data-connector={c.kind} data-client={c.client ?? "RGS"}>
                  <div className="flex items-start justify-between gap-2">
                    <div><p className="font-semibold">{c.name}</p><p className="text-xs text-muted">{c.client ? `For ${c.client}` : "RGS's own system"} · {c.direction} · {CONNECTORS[c.kind]?.protocol}</p></div>
                    <Pill tone={tone(c.status)}>{c.status.replace("_", " ")}</Pill>
                  </div>
                  <details className="mt-2"><summary className="cursor-pointer text-xs text-muted">Field mapping ({c.mapping.length})</summary>
                    <table className="mt-1 w-full text-xs"><tbody>{c.mapping.map((m, i) => <tr key={i} className="border-t border-line"><td className="py-1 font-mono">{m.onesite}</td><td className="px-1">→</td><td className="font-mono">{m.external}</td><td className="text-muted">{m.transform}</td></tr>)}</tbody></table>
                    {c.config?.secret_ref && <p className="mt-1 text-xs text-muted">Credentials: <span className="font-mono">{c.config.secret_ref}</span></p>}
                  </details>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {c.status === "not_connected" && <form action={connectorAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="connect" /><button className="rounded-lg border border-line px-2 py-1 text-xs font-semibold">Connect sandbox</button></form>}
                    {["sandbox", "connected", "error"].includes(c.status) && <form action={connectorAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="sync" /><button className="rounded-lg bg-ink px-2 py-1 text-xs font-semibold text-white">Run sync</button></form>}
                    {c.status === "sandbox" && <form action={connectorAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value="live" /><button className="rounded-lg border border-line px-2 py-1 text-xs">Go live</button></form>}
                    {c.status !== "not_connected" && <form action={connectorAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="op" value={c.status === "paused" ? "connect" : "pause"} /><button className="rounded-lg px-2 py-1 text-xs text-muted">{c.status === "paused" ? "Resume" : "Pause"}</button></form>}
                    <span className="self-center text-xs text-muted">{c.last_sync_at ? `last sync ${new Date(c.last_sync_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}` : "never synced"} · {c.runs} run(s)</span>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        );
      })}
      <Card title="Sync runs" id="run">
        <Table minWidth={720} head={["When", "Connector", "Entity", "Records", "Accepted", "Need fixing", ""]}>
          {d.runs.map((r) => (
            <tr key={r.id} data-run={r.id} className={sel?.id === r.id ? "bg-brand-50" : ""}>
              <Td className="whitespace-nowrap text-xs">{new Date(r.started_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</Td>
              <Td>{r.name}{r.client && <span className="text-xs text-muted"> · {r.client}</span>}</Td><Td className="text-xs">{r.entity}</Td><Td>{r.records}</Td><Td>{r.ok}</Td><Td>{r.failed ? <Pill tone="red">{r.failed}</Pill> : 0}</Td>
              <Td><Link href={`/ops/integrations?run=${r.id}#run`} className="text-xs font-semibold text-brand-600">Log</Link></Td>
            </tr>
          ))}
        </Table>
        {sel && (
          <ul className="mt-3 grid gap-1 text-xs" data-run-log>
            {sel.log.map((l, i) => <li key={i} className="flex gap-2"><Pill tone={l.status === "ok" ? "green" : l.status === "failed" ? "red" : "neutral"}>{l.status}</Pill><Mono>{l.ref}</Mono><span className="flex-1">{l.message}</span>{l.external_id && <Mono>{l.external_id}</Mono>}</li>)}
          </ul>
        )}
      </Card>
    </div>
  );
}
