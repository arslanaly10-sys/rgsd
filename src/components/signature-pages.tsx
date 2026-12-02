import Link from "next/link";
import { Card, Flash, Kpi, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { rows, withUser } from "@/lib/db";
import { CUI, cuiOverview, dossier, recentGate, shipments, STAGES, warRoom } from "@/lib/signature";
import { advanceShipmentAction, gateAction } from "@/lib/actions/signature";
import { PrintButton } from "@/components/command/print-button";
import { sar } from "@/components/command/format";

const RISK = { high: { tone: "red" as const, en: "High: wet insulation in the corrosion band" }, watch: { tone: "yellow" as const, en: "Watch: moisture rising" }, ok: { tone: "green" as const, en: "Dry" } };
const RISK_FILL = { high: "#c81e1e", watch: "#e0a300", ok: "#15803d" };

function Spark({ values, max = 40, color }: { values: number[]; max?: number; color: string }) {
  if (values.length < 2) return null;
  const W = 140, H = 34, x = (i: number) => (i * W) / (values.length - 1), y = (v: number) => H - (Math.min(v, max) / max) * H;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-9 w-36" role="img" aria-label={`Moisture ${values.at(-1)}%`}>
      <line x1="0" x2={W} y1={y(CUI.high)} y2={y(CUI.high)} stroke="#c81e1e" strokeDasharray="3 3" strokeOpacity=".5" />
      <path d={values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("")} fill="none" stroke={color} strokeWidth="2" />
    </svg>
  );
}

export async function CuiPage({ s }: { s: Session }) {
  const list = await cuiOverview(s);
  const by = (r: string) => list.filter((x) => x.risk === r).length;
  const groups = [...new Set(list.map((x) => `${x.project} · ${x.area ?? ""}`))];
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Corrosion under insulation" sub={`Sensors under RGS insulation report moisture and pipe temperature. Wet insulation on steel between ${CUI.bandLow} °C and ${CUI.bandHigh} °C corrodes fastest; sustained moisture above ${CUI.high}% for ${CUI.sustainHours} h flags the spot for a CUI window before it becomes a leak.`} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Sensors" value={list.length} />
        <Kpi label="High risk" value={by("high")} tone={by("high") ? "red" : "default"} />
        <Kpi label="Watch" value={by("watch")} tone={by("watch") ? "yellow" : "default"} />
        <Kpi label="Dry" value={by("ok")} />
      </div>
      {groups.map((g) => (
        <Card key={g} title={g}>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.filter((x) => `${x.project} · ${x.area ?? ""}` === g).map((x) => (
              <div key={x.tag} className="rounded-xl border-2 p-3" style={{ borderColor: RISK_FILL[x.risk] }} data-cui={x.risk} data-sensor={x.tag}>
                <div className="flex items-center justify-between"><Mono>{x.tag}</Mono><Pill tone={RISK[x.risk].tone}>{x.risk}</Pill></div>
                <p className="mt-1 text-xs text-muted">{x.location} · {x.line_service}</p>
                <div className="mt-2 flex items-end justify-between gap-2">
                  <div className="text-sm"><b className="text-xl tabular-nums">{x.moisture ?? "—"}%</b> moisture<br /><span className="text-xs text-muted">{x.temp ?? "—"} °C pipe</span></div>
                  <Spark values={x.series.map((p) => p.moisture)} color={RISK_FILL[x.risk]} />
                </div>
                <p className="mt-1 text-xs">{RISK[x.risk].en}</p>
              </div>
            ))}
          </div>
        </Card>
      ))}
      <p className="text-xs text-muted">Sample readings. Thresholds are starting values to be tuned with RGS&apos;s inspection engineers and each client&apos;s corrosion team.</p>
    </div>
  );
}

export async function WarRoomPage({ s, site }: { s: Session; site: string }) {
  const base = s.isStaff ? "/ops" : "/client";
  const d = await warRoom(s, site);
  if (!d) return <p>Choose a site.</p>;
  const st = (k: string) => d.byStatus.find((x) => x.status === k)?.n ?? 0;
  const maxH = Math.max(1, ...d.handovers.map((x) => x.n));
  const totalDelay = d.delays.reduce((a, x) => a + Number(x.hours), 0);
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title={`Turnaround war room · ${d.site.code}`} sub={`${d.site.name}: every scaffold from erection to handover to dismantling, by unit, with today's risks.`} />
      <div className="flex flex-wrap gap-2">{d.sites.map((x) => <Link key={x.code} href={`${base}/warroom?site=${x.code}`} className={`rounded-full px-3 py-1 font-mono text-xs font-semibold ${x.code === d.site.code ? "bg-ink text-white" : "border border-line bg-panel"}`}>{x.code} · {x.n}</Link>)}</div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-warroom>
        <Kpi label="Being erected" value={st("erecting")} />
        <Kpi label="In use (green / yellow)" value={st("green") + st("yellow")} tone="brand" />
        <Kpi label="Red · do not use" value={st("red")} tone={st("red") ? "red" : "default"} />
        <Kpi label="Inspections due ≤ 2 days" value={d.due.length} tone={d.due.length ? "yellow" : "default"} />
        <Kpi label="Delay hours (14 d)" value={totalDelay} />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card title="By unit">
          <Table minWidth={560} head={["Unit / area", "Erecting", "Green", "Yellow", "Red", "Dismantled"]}>
            {d.units.map((u) => <tr key={u.unit} data-unit={u.unit}><Td>{u.unit}</Td><Td>{u.erecting}</Td><Td className="text-tag-green">{u.green}</Td><Td className="text-tag-yellow">{u.yellow}</Td><Td className="font-semibold text-tag-red">{u.red || ""}</Td><Td className="text-muted">{u.dismantled}</Td></tr>)}
          </Table>
        </Card>
        <Card title="Scaffolds tagged safe per day">
          <div className="flex h-36 items-end gap-1" aria-label="Handovers per day">
            {d.handovers.map((h) => <div key={h.day} className="flex flex-1 flex-col items-center gap-1" title={`${h.day}: ${h.n}`}><span className="text-[10px] tabular-nums">{h.n}</span><div className="w-full rounded-t bg-brand" style={{ height: `${(h.n / maxH) * 100}px` }} /><span className="text-[9px] text-muted">{h.day.slice(8)}</span></div>)}
          </div>
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Red tags">{d.reds.length ? <ul className="grid gap-1 text-sm">{d.reds.map((r) => <li key={r.tag_no}><Link href={`${base}/scaffolds/${r.tag_no}`} className="font-semibold text-tag-red"><Mono>{r.tag_no}</Mono></Link> {r.location_desc}</li>)}</ul> : <p className="text-sm text-muted">None.</p>}</Card>
        <Card title="Inspections due">{d.due.length ? <ul className="grid gap-1 text-sm">{d.due.map((r) => <li key={r.tag_no}><Mono>{r.tag_no}</Mono> {r.location_desc} <span className="text-xs text-muted">· {r.next_inspection_due}</span></li>)}</ul> : <p className="text-sm text-muted">Nothing due in 2 days.</p>}</Card>
        <Card title="Delays by cause (14 days)">{d.delays.length ? <ul className="grid gap-1 text-sm">{d.delays.map((x) => <li key={x.cause} className="flex justify-between"><span className="capitalize">{x.cause}</span><span className="tabular-nums">{Number(x.hours)} h · {x.n}</span></li>)}</ul> : <p className="text-sm text-muted">No delays recorded in the site diaries.</p>}</Card>
      </div>
    </div>
  );
}

export async function ShipmentsPage({ s, msg }: { s: Session; msg?: string }) {
  const list = await shipments(s);
  const field = "rounded border border-line bg-panel px-1.5 py-1 text-xs";
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Material tracking" sub="From the Oracle purchase order to the yard, onto the truck, and signed for on site with the handheld or a badge tap." />
      <Flash msg={msg} />
      <Card>
        <Table minWidth={980} head={["Shipment", "Item", "Site", "PO · supplier", "Progress", "ETA / delivered", "Signed", ""]} empty={list.length ? undefined : "No shipments."}>
          {list.map((m) => { const i = STAGES.findIndex((x) => x[0] === m.stage); return (
            <tr key={m.id} data-shipment={m.ref} data-stage={m.stage}>
              <Td><Mono>{m.ref}</Mono></Td><Td>{Number(m.qty).toLocaleString("en-US")} {m.uom} · {m.item}</Td><Td><Mono>{m.site}</Mono></Td>
              <Td className="text-xs">{m.po_no}<br /><span className="text-muted">{m.supplier}</span></Td>
              <Td><div className="flex gap-1" aria-label={STAGES[i][1]}>{STAGES.map((x, k) => <span key={x[0]} title={x[1]} className={`h-2 w-8 rounded-full ${k <= i ? "bg-brand" : "bg-line"}`} />)}</div><span className="text-xs">{STAGES[i][1]}</span></Td>
              <Td className="text-xs">{m.delivered_at ? new Date(m.delivered_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }) : m.eta ?? "—"}{m.vehicle && <><br /><span className="text-muted">{m.vehicle}</span></>}</Td>
              <Td className="text-xs">{m.signed_by_name ? `${m.signed_by_name} · ${m.signed_via?.replace("_", " ")}` : "—"}</Td>
              <Td>{s.isStaff && m.stage !== "delivered" && (
                <form action={advanceShipmentAction} className="flex flex-wrap gap-1"><input type="hidden" name="ref" value={m.ref} />
                  {m.stage === "dispatched" && <><input name="name" placeholder="Received by" aria-label="Received by" className={field} /><select name="via" aria-label="Signed via" className={field}><option value="handheld">Handheld</option><option value="nfc_badge">Badge tap</option><option value="paper">Paper</option></select></>}
                  <button className="rounded bg-ink px-2 py-1 text-xs font-semibold text-white">{STAGES[i + 1][1].split(" ")[0]}</button></form>
              )}</Td>
            </tr>); })}
        </Table>
      </Card>
    </div>
  );
}

export async function GatePage({ s, site, result, who, why, badge, msg }: { s: Session; site?: string; result?: string; who?: string; why?: string; badge?: string; msg?: string }) {
  const sites = await withUser(s, (db) => rows<{ code: string; name: string }>(db, "select code, name from sites where status = 'active' order by code"));
  const recent = await recentGate(s);
  const reasons = (why ?? "").split("|").filter(Boolean);
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Site gate" sub="Tap or scan the worker's badge. Entry is allowed only with valid, verified certificates for this site: offshore survival and H2S, Aramco ID, working at height, scaffold card." />
      <Flash msg={msg} />
      <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
        <Card title="Check a badge">
          <form action={gateAction} className="grid gap-3" data-gate-form>
            <select name="site" defaultValue={site ?? "KRN"} aria-label="Site" className="rounded-lg border border-line bg-panel px-3 py-2">{sites.map((x) => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}</select>
            <input name="badge" autoFocus autoComplete="off" required placeholder="Tap badge or scan (NFC / barcode reader types here)" aria-label="Badge" className="rounded-xl border border-line bg-panel px-4 py-4 font-mono text-lg" />
            <input type="hidden" name="reader" value="nfc" />
            <button className="rounded-xl bg-ink py-3 font-semibold text-white">Check</button>
          </form>
        </Card>
        {result && (
          <div className={`rounded-2xl p-6 text-white ${result === "allowed" ? "bg-tag-green" : "bg-tag-red"}`} data-gate-result={result}>
            <p className="text-4xl font-bold">{result === "allowed" ? "ALLOWED" : "DENIED"}</p>
            <p className="text-lg" dir="rtl">{result === "allowed" ? "مسموح بالدخول" : "الدخول مرفوض"}</p>
            <p className="mt-2 text-lg font-semibold">{who || badge}</p>
            {reasons.length > 0 && <ul className="mt-2 list-disc ps-5">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          </div>
        )}
      </div>
      <Card title="Recent checks">
        <Table minWidth={640} head={["When", "Site", "Badge", "Worker", "Result", "Why"]}>
          {recent.map((g, i) => <tr key={i}><Td className="whitespace-nowrap text-xs">{new Date(g.checked_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short" })}</Td><Td><Mono>{g.site}</Mono></Td><Td><Mono>{g.badge}</Mono></Td><Td>{g.name ?? "—"}</Td><Td><Pill tone={g.result === "allowed" ? "green" : "red"}>{g.result}</Pill></Td><Td className="text-xs">{g.reasons.join("; ")}</Td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

export async function DossierPage({ s, projectId }: { s: Session; projectId: string }) {
  const d = await dossier(s, projectId);
  if (!d) return <p>Project not found.</p>;
  const { p } = d;
  const total = d.areas.reduce((a, x) => a + Number(x.stage_pct), 0) / Math.max(1, d.areas.length);
  const section = "mt-6 break-inside-avoid";
  return (
    <div className="min-h-dvh bg-canvas p-6 print:bg-white print:p-0" dir="ltr" lang="en">
      <div className="mx-auto mb-4 flex max-w-[210mm] justify-between print:hidden"><Link href={`${s.isStaff ? "/ops" : "/client"}/projects/${p.id}`} className="text-sm text-muted">← Project</Link><PrintButton /></div>
      <article className="mx-auto max-w-[210mm] bg-white p-10 text-sm text-ink shadow print:shadow-none" data-dossier>
        <header className="flex items-start justify-between border-b-4 border-brand pb-4">
          <div><p className="text-xs uppercase text-muted">Handover dossier · ملف التسليم</p><h1 className="mt-1 text-2xl font-bold">{p.name.split(" · ")[0]}</h1><p className="text-muted">{p.ref} · {p.client} · {p.site} {p.site_name}</p></div>
          <img src="/brand/rgs-logo.png" alt="RGS" className="h-12 w-12" />
        </header>
        <dl className="mt-4 grid grid-cols-4 gap-3">
          <div><dt className="text-xs text-muted">PO</dt><dd className="font-semibold">{p.po_number ?? "—"}</dd></div>
          <div><dt className="text-xs text-muted">Contract value</dt><dd className="font-semibold">{sar(Number(p.contract_value))}</dd></div>
          <div><dt className="text-xs text-muted">Period</dt><dd className="font-semibold">{p.start_date} → {p.end_date}</dd></div>
          <div><dt className="text-xs text-muted">Overall progress</dt><dd className="font-semibold">{Math.round(total)}%</dd></div>
        </dl>
        <section className={section}><h2 className="text-base font-bold">1. Scope and final quantities</h2>
          <table className="mt-2 w-full border-collapse text-xs"><thead><tr className="bg-canvas">{["Area", "Line", "BOQ", "Installed", "Approved", "Progress"].map((h) => <th key={h} className="border border-line px-2 py-1 text-left">{h}</th>)}</tr></thead>
            <tbody>{d.areas.map((a) => <tr key={a.code}><td className="border border-line px-2 py-1">{a.code} {a.name}</td><td className="border border-line px-2 py-1">{a.service_line}</td><td className="border border-line px-2 py-1">{Number(a.boq_qty)} {a.uom}</td><td className="border border-line px-2 py-1">{Number(a.installed_qty)}</td><td className="border border-line px-2 py-1">{Number(a.approved_qty)}</td><td className="border border-line px-2 py-1">{Math.round(Number(a.stage_pct))}%</td></tr>)}</tbody></table></section>
        <section className={section}><h2 className="text-base font-bold">2. Inspections and tests</h2><p>{d.inspections.n} scaffold inspections on this site, {d.inspections.green} tagged green; last on {d.inspections.last ?? "—"}.</p></section>
        <section className={section}><h2 className="text-base font-bold">3. Signed-off work</h2>{d.signoffs.length ? <ul className="mt-1 list-disc ps-5">{d.signoffs.map((x, i) => <li key={i}>{x.title} · {x.status}{x.decided_at ? ` · ${x.decided_at}` : ""}</li>)}</ul> : <p>None recorded.</p>}</section>
        <section className={section}><h2 className="text-base font-bold">4. Daily site diaries</h2><p>{d.diaries.total} diaries, {d.diaries.approved} approved by both sides, {d.diaries.disputed} with open disputes; {Number(d.diaries.hours ?? 0).toLocaleString("en-US")} man-hours recorded.</p></section>
        <section className={section}><h2 className="text-base font-bold">5. Findings</h2>{d.findings.length ? <ul className="mt-1 list-disc ps-5">{d.findings.map((f) => <li key={f.ref}>{f.ref} {f.title} · {f.status}</li>)}</ul> : <p>No findings.</p>}</section>
        <section className={section}><h2 className="text-base font-bold">6. Warranties</h2>{d.warranties.length ? <ul className="mt-1 list-disc ps-5">{d.warranties.map((w) => <li key={w.ref}>{w.ref} · {w.system} · {w.years} years · {w.coverage}</li>)}</ul> : <p>None.</p>}</section>
        <section className={section}><h2 className="text-base font-bold">7. Documents</h2><ul className="mt-1 grid grid-cols-2 gap-x-4 text-xs">{d.files.map((f) => <li key={f.id}>{f.category.replace(/_/g, " ")}: {f.title}</li>)}</ul></section>
        <section className={`${section} grid grid-cols-2 gap-6`}>
          {["Handed over by (RGS)", "Accepted by (client)"].map((h) => <div key={h} className="border-t border-ink pt-2 text-xs"><p className="font-semibold">{h}</p><p className="mt-6">Name, signature, date</p></div>)}
        </section>
      </article>
    </div>
  );
}
