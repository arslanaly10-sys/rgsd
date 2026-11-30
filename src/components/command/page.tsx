import Link from "next/link";
import { Card, Kpi, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { commandCentre } from "@/lib/command";
import { Donut, HBars, Heatmap, LineChart, StackedBars } from "./charts";
import { SERIES, STATUS, num, sar } from "./format";

const pct = (v: number) => `${Math.round(v * 100)}%`;

export async function CommandCentre({ s, days, site }: { s: Session; days: number; site?: string }) {
  const base = s.isStaff ? "/ops" : "/client";
  const d = await commandCentre(s, { days, site });
  const q = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const v = { days, site, ...over };
    if (v.days) p.set("days", String(v.days));
    if (v.site) p.set("site", String(v.site));
    return `${base}/command?${p}`;
  };
  const t = d.totals;
  const slipping = d.forecast.slip.filter((p) => p.risk !== "low");
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title={d.site ? `Command centre · ${d.site.code}` : "Command centre"}
        sub={d.site ? d.site.name : s.isStaff ? "Every site, every service line: money, programme, safety and quality in one view." : `${s.companyName}: your portfolio with RGS, live.`}
        actions={<div className="flex flex-wrap gap-2">
          <Link href={`${base}/command/daily${site ? `?site=${site}` : ""}`} className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-semibold">Daily report</Link>
          {s.trustLevel >= 2 && <Link href={`${base}/command/schedules`} className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-semibold">Scheduled reports</Link>}
          {s.trustLevel >= 3 && <a href={`/api/warehouse/metrics_daily?days=${days}`} className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-semibold">Export for Power BI</a>}
        </div>} />

      {/* Filters: one row, above every chart. */}
      <div className="flex flex-wrap items-center gap-2 text-sm" role="toolbar" aria-label="Filters">
        <span className="text-xs text-muted">Period</span>
        {[30, 90, 180].map((n) => <Link key={n} href={q({ days: n })} aria-current={days === n ? "true" : undefined} className={`rounded-full px-3 py-1 text-xs font-semibold ${days === n ? "bg-ink text-white" : "border border-line bg-panel"}`}>{n} days</Link>)}
        <span className="ms-3 text-xs text-muted">Site</span>
        <Link href={q({ site: "" })} className={`rounded-full px-3 py-1 text-xs font-semibold ${!site ? "bg-ink text-white" : "border border-line bg-panel"}`}>All</Link>
        {d.sites.map((x) => <Link key={x.code} data-site-filter={x.code} href={q({ site: x.code })} className={`rounded-full px-2.5 py-1 font-mono text-xs font-semibold ${site === x.code ? "bg-ink text-white" : "border border-line bg-panel"}`}>{x.code}</Link>)}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" data-kpis>
        <Kpi label="Earned value" value={sar(t.earned)} hint={<>SPI <b data-spi>{t.spi.toFixed(2)}</b> vs plan</>} tone={t.spi < 0.95 ? "yellow" : "default"} />
        <Kpi label="Invoiced" value={sar(t.invoiced)} />
        <Kpi label="Collected" value={sar(t.collected)} hint={`${pct(t.collectionRate)} of invoiced in period${t.collectionRate > 1 ? " (incl. earlier invoices)" : ""}`} />
        <Kpi label="Headcount now" value={num(t.head)} hint={`Saudization ${pct(t.saudiPct)}`} />
        <Kpi label="Days since recordable" value={t.daysSinceRecordable ?? "—"} tone="brand" />
        <Kpi label="Near misses reported" value={t.near} hint="reporting is good" />
        <Kpi label="Inspections" value={num(t.insp)} hint={`in ${days} days`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Cash: invoiced vs collected (cumulative)"><LineChart labels={d.labels} series={[{ name: "Invoiced", values: d.cash.invoiced }, { name: "Collected", values: d.cash.collected }]} /></Card>
        <Card title="Programme: earned vs planned value (cumulative)"><LineChart labels={d.labels} series={[{ name: "Earned", values: d.value.earned }, { name: "Planned", values: d.value.planned, dashed: true }]} /></Card>
        <Card title="Manhours by service line"><StackedBars labels={d.labels} series={[{ name: "Scaffolding", values: d.manhours.scaffolding }, { name: "Waterproofing", values: d.manhours.waterproofing }, { name: "Insulation", values: d.manhours.insulation }]} /></Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Scaffold tags now"><Donut centre={String(d.tags.reduce((a, x) => a + x.value, 0))} slices={d.tags.map((x) => ({ label: x.key === "green" ? "Green · safe" : x.key === "yellow" ? "Yellow · restricted" : "Red · do not use", value: x.value, color: STATUS[x.key as keyof typeof STATUS] }))} /></Card>
          <Card title="Receivables by age"><HBars items={d.ageing} color={SERIES[1]} /><p className="mt-2 text-xs text-muted">Unpaid issued invoices, by days past due.</p></Card>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Card title="Inspections per site, last 14 days"><Heatmap rows={d.heat.rows} cols={d.heat.cols} values={d.heat.values} rowHrefs={Object.fromEntries(d.heat.rows.map((r) => [r, q({ site: r })]))} /></Card>
        <Card title="Predicted, not just reported" id="forecast">
          <div className="grid gap-4">
            <div>
              <p className="text-sm font-semibold">Cash expected in the next 8 weeks</p>
              <StackedBars labels={d.forecast.cash.map((w) => w.label)} series={[{ name: "Expected receipts", values: d.forecast.cash.map((w) => w.value) }]} fmt="sar" height={150} />
              <p className="text-xs text-muted">Each open invoice is placed at its due date plus that client&apos;s average payment delay so far ({d.forecast.delays.map((x) => `${x.name.split(" ")[0]} ${Math.round(x.days)} d`).join(", ") || "no history yet"}). {d.forecast.beyond > 0 && `${sar(d.forecast.beyond)} expected later.`}</p>
            </div>
            <div>
              <p className="text-sm font-semibold">Scaffold inspections falling due, next 14 days</p>
              <StackedBars labels={d.forecast.inspectionsDue.map((x) => x.label)} series={[{ name: "Due", values: d.forecast.inspectionsDue.map((x) => x.value) }]} height={110} />
              {s.isStaff && <p className="text-xs text-muted">{d.forecast.certsExpiring} worker certificates expire in the next 60 days.</p>}
            </div>
          </div>
        </Card>
      </div>

      <Card title={`Programme forecast · ${slipping.length} project(s) at risk`} id="slip">
        <Table minWidth={760} head={["Project", "Site", "SPI (30 d)", "Contract end", "Forecast end", "Slip", "Open findings", "Risk"]} empty={d.forecast.slip.length ? undefined : "No active projects in this view."}>
          {d.forecast.slip.map((p) => (
            <tr key={p.id} data-slip={p.ref}>
              <Td><Link href={`${base}/projects/${p.id}`} className="font-semibold text-brand-600 hover:underline"><Mono>{p.ref}</Mono></Link> <span className="text-xs">{p.name}</span></Td>
              <Td><Link href={q({ site: p.site })}><Mono>{p.site}</Mono></Link></Td>
              <Td className="tabular-nums">{p.spi.toFixed(2)}</Td>
              <Td className="whitespace-nowrap">{p.end_date}</Td>
              <Td className="whitespace-nowrap">{p.forecastEnd}</Td>
              <Td className="tabular-nums">{p.slipDays > 0 ? `+${p.slipDays} d` : `${p.slipDays} d`}</Td>
              <Td>{p.findings}</Td>
              <Td><Pill tone={p.risk === "high" ? "red" : p.risk === "medium" ? "yellow" : "green"}>{p.risk}</Pill></Td>
            </tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-muted">Forecast end = remaining duration ÷ schedule performance (earned ÷ planned value) over the last 30 days. High risk: more than 3 weeks late or more than 3 open findings.</p>
      </Card>

      {!d.site && (
        <Card title="Sites · drill down" id="sites">
          <Table minWidth={900} head={["Site", "Client", "Earned", "SPI", "Collected", "Headcount", "Saudization", "Tags green", "Open findings", "Near misses"]}>
            {d.sites.map((x) => (
              <tr key={x.code} data-site-row={x.code}>
                <Td><Link href={q({ site: x.code })} className="font-semibold text-brand-600 hover:underline"><Mono>{x.code}</Mono></Link> <span className="text-xs">{x.name}</span></Td>
                <Td className="text-xs">{x.client}</Td>
                <Td className="tabular-nums">{sar(Number(x.earned))}</Td>
                <Td className="tabular-nums">{x.spi < 0.95 ? <Pill tone="yellow">{x.spi.toFixed(2)}</Pill> : x.spi.toFixed(2)}</Td>
                <Td className="tabular-nums">{sar(Number(x.collected))}</Td>
                <Td className="tabular-nums">{x.head}</Td>
                <Td className="tabular-nums">{pct(x.saudiPct)}</Td>
                <Td className="tabular-nums">{pct(x.greenPct)}</Td>
                <Td>{x.findings}</Td>
                <Td>{x.near}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-muted">Drill down: site → its projects (programme forecast) → areas and progress → each scaffold tag and its inspection history. Earlier months are sample history; today is computed live from operations.</p>
        </Card>
      )}
      {d.site && (
        <div className="flex flex-wrap gap-2 text-sm">
          <Link href={`${base}/scaffolds?site=${d.site.code}`} className="rounded-lg border border-line bg-panel px-3 py-1.5 font-semibold">Scaffold tags at {d.site.code} →</Link>
          {s.isStaff && <Link href={`/ops/edge`} className="rounded-lg border border-line bg-panel px-3 py-1.5 font-semibold">Field ledger →</Link>}
          <Link href={q({ site: "" })} className="rounded-lg px-3 py-1.5 text-muted">← All sites</Link>
        </div>
      )}
    </div>
  );
}
