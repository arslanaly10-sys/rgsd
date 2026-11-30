import Link from "next/link";
import { Card, Flash, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { rows, withUser } from "@/lib/db";
import { dailyReport } from "@/lib/command";
import { scheduleAction } from "@/lib/actions/command";
import { PrintButton } from "./print-button";

const KSA_TODAY = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);

export async function DailyReportPage({ s, site, date }: { s: Session; site?: string; date?: string }) {
  const base = s.isStaff ? "/ops" : "/client";
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : KSA_TODAY();
  const d = await dailyReport(s, site, day);
  const by = <T extends { code: string }>(list: T[], code: string) => list.filter((x) => x.code === code);
  return (
    <div className="grid gap-5 print:gap-3" dir="ltr" lang="en">
      <PageHeader title={`Daily site report · ${day}`} sub={site ? d.sites[0]?.name : `${d.sites.length} active sites`}
        actions={<div className="flex gap-2 print:hidden"><Link href={`${base}/command${site ? `?site=${site}` : ""}`} className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm">← Command centre</Link><PrintButton /></div>} />
      <form className="flex flex-wrap items-end gap-2 text-sm print:hidden">
        <label className="grid gap-1 text-xs text-muted">Date<input type="date" name="date" defaultValue={day} className="rounded-lg border border-line bg-panel px-2 py-1 text-sm text-ink" /></label>
        {site && <input type="hidden" name="site" value={site} />}
        <button className="rounded-lg bg-ink px-3 py-1.5 font-semibold text-white">Show</button>
      </form>
      {d.sites.map((x) => {
        const crew = by(d.crew, x.code), prog = by(d.progress, x.code), insp = by(d.inspections, x.code), led = by(d.ledger, x.code)[0], inc = by(d.incidents, x.code), fnd = by(d.findings, x.code), ptw = by(d.permits, x.code);
        const total = crew.reduce((a, c) => a + c.c, 0);
        return (
          <Card key={x.code} title={`${x.code} · ${x.name}`} action={<span className="text-xs text-muted">{x.client}{x.zone !== "open" && ` · ${x.zone}`}</span>} className="break-inside-avoid">
            <div data-daily={x.code} className="grid gap-4 text-sm md:grid-cols-2">
              <section><h3 className="eyebrow mb-1">Manpower · {total}</h3>
                {crew.length ? <p>{crew.map((c) => `${c.trade.replace(/_/g, " ")} ${c.c}`).join(" · ")}</p> : <p className="text-muted">No crew assigned.</p>}
                {total > 0 && <p className="text-xs text-muted">Saudi nationals {crew.reduce((a, c) => a + c.saudi, 0)} of {total}</p>}
              </section>
              <section><h3 className="eyebrow mb-1">Permits active · {ptw.length}</h3>{ptw.length ? <ul>{ptw.map((p) => <li key={p.ref}><Mono>{p.ref}</Mono> {p.kind.replace(/_/g, " ")} · to {p.valid_to}</li>)}</ul> : <p className="text-muted">None.</p>}</section>
              <section className="md:col-span-2"><h3 className="eyebrow mb-1">Progress today · {prog.length}</h3>
                {prog.length ? <Table minWidth={560} head={["Area", "Line", "Qty", "Value", "Stage / notes", "By"]}>{prog.map((p, i) => <tr key={i}><Td><Mono>{p.area}</Mono> <span className="text-xs">{p.area_name}</span></Td><Td className="text-xs">{p.service_line}</Td><Td className="tabular-nums">{Number(p.qty)} {p.uom}</Td><Td className="tabular-nums">SAR {Math.round(Number(p.value)).toLocaleString("en-US")}</Td><Td className="text-xs">{[p.stage, p.notes].filter(Boolean).join(" · ")}</Td><Td className="text-xs">{p.by}</Td></tr>)}</Table> : <p className="text-muted">No progress reported.</p>}
              </section>
              <section><h3 className="eyebrow mb-1">Inspections · {insp.length}</h3>{insp.length ? <ul className="grid gap-0.5">{insp.map((i, k) => <li key={k}><Mono>{i.at}</Mono> <Mono>{i.tag_no}</Mono> <Pill tone={i.result === "green" ? "green" : i.result === "yellow" ? "yellow" : "red"}>{i.result}</Pill> {i.inspector}{i.restrictions && <span className="text-xs text-muted"> · {i.restrictions}</span>}</li>)}</ul> : <p className="text-muted">None today.</p>}
                {led && <p className="mt-1 text-xs text-muted">Field ledger: {led.records} signed records, {led.reads} camera-free tag reads{led.musters ? `, ${led.musters} muster(s)` : ""}.</p>}
              </section>
              <section><h3 className="eyebrow mb-1">Safety and quality</h3>
                {inc.length ? <ul>{inc.map((i, k) => <li key={k}><Pill tone={i.kind === "near_miss" || i.kind === "observation" ? "yellow" : "red"}>{i.kind.replace(/_/g, " ")}</Pill> {i.title}</li>)}</ul> : <p>No incidents reported.</p>}
                <p className="mt-1">{fnd.length} open finding(s){fnd.length > 0 && `: ${fnd.slice(0, 3).map((f) => f.ref).join(", ")}`}</p>
              </section>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

const KIND: Record<string, string> = { daily_site: "Daily site report", weekly_exec: "Weekly executive summary", board_pack: "Monthly board pack" };
const CADENCE = (c: string) => c === "daily" ? "Every day" : c.startsWith("weekly:") ? `Every ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][Number(c.split(":")[1])]}` : `Monthly on day ${c.split(":")[1]}`;

export async function SchedulesPage({ s, msg }: { s: Session; msg?: string }) {
  const base = s.isStaff ? "/ops" : "/client";
  const data = await withUser(s, async (db) => ({
    list: await rows<{ id: string; kind: string; cadence: string; send_at: string; channel: string; recipients: string[]; enabled: boolean; last_sent_at: string | null; site: string | null; owner: string }>(db,
      "select rs.id, rs.kind, rs.cadence, rs.send_at, rs.channel, rs.recipients, rs.enabled, rs.last_sent_at, si.code site, p.full_name owner from report_schedules rs left join sites si on si.id = rs.site_id join profiles p on p.id = rs.owner_id order by rs.created_at"),
    sites: await rows<{ code: string; name: string }>(db, "select code, name from sites where status = 'active' order by code"),
  }));
  const canEdit = s.role !== "client_viewer";
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Scheduled reports" sub="Reports that write and send themselves: daily site reports, the weekly executive summary and the monthly board pack." actions={<Link href={`${base}/command`} className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm">← Command centre</Link>} />
      <Flash msg={msg} />
      <Card title="Schedules">
        <Table minWidth={820} head={["Report", "Site", "When", "Channel", "Recipients", "Owner", "Last sent", ""]} empty={data.list.length ? undefined : "No schedules yet."}>
          {data.list.map((r) => (
            <tr key={r.id} data-schedule={r.kind}>
              <Td className="font-semibold">{KIND[r.kind]}</Td><Td><Mono>{r.site ?? "All"}</Mono></Td><Td className="text-xs">{CADENCE(r.cadence)} · {r.send_at} KSA</Td>
              <Td><Pill>{r.channel}</Pill></Td><Td className="text-xs">{r.recipients.join(", ")}</Td><Td className="text-xs">{r.owner}</Td>
              <Td className="text-xs">{r.last_sent_at ? new Date(r.last_sent_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }) : "never"}</Td>
              <Td>{canEdit && <div className="flex gap-1">
                <form action={scheduleAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="send" /><button className="rounded border border-line px-2 py-1 text-xs font-semibold">Send now</button></form>
                <form action={scheduleAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="toggle" /><button className="rounded px-2 py-1 text-xs text-muted">{r.enabled ? "Pause" : "Resume"}</button></form>
              </div>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      {canEdit && (
        <Card title="New schedule">
          <form action={scheduleAction} className="grid gap-3 text-sm md:grid-cols-3">
            <input type="hidden" name="op" value="create" />
            <label className="grid gap-1"><span className="text-xs text-muted">Report</span><select name="kind" className="rounded-lg border border-line bg-panel px-2 py-1.5">{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="grid gap-1"><span className="text-xs text-muted">Site (daily report)</span><select name="site" className="rounded-lg border border-line bg-panel px-2 py-1.5"><option value="">All sites</option>{data.sites.map((x) => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}</select></label>
            <label className="grid gap-1"><span className="text-xs text-muted">When</span><select name="cadence" className="rounded-lg border border-line bg-panel px-2 py-1.5"><option value="daily">Every day</option><option value="weekly:0">Every Sunday</option><option value="monthly:1">1st of the month</option></select></label>
            <label className="grid gap-1"><span className="text-xs text-muted">Channel</span><select name="channel" className="rounded-lg border border-line bg-panel px-2 py-1.5"><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select></label>
            <label className="grid gap-1 md:col-span-2"><span className="text-xs text-muted">Recipients (comma-separated emails or numbers)</span><input name="recipients" required defaultValue={s.email} className="rounded-lg border border-line bg-panel px-2 py-1.5" /></label>
            <div><button className="rounded-lg bg-ink px-4 py-2 font-semibold text-white">Add schedule</button></div>
          </form>
        </Card>
      )}
    </div>
  );
}
