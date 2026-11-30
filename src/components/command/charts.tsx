"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { SERIES, num, sar } from "./format";

/*
 * Small chart kit for the command centre. Fixed categorical order (validated: blue, orange, aqua), one y-axis per chart,
 * thin marks, recessive grid, a legend for 2+ series, hover tooltips on every mark and a table view behind each chart.
 */
const SEQ = ["#eef5fe", "#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
const GRID = "#e3e6eb", INK2 = "#5f6b7a";

type Fmt = "sar" | "num";
const fmtOf = (f: Fmt) => (f === "sar" ? sar : num);

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v) ?? v;
}

function Tip({ x, y, children }: { x: number | string; y: number; children: ReactNode }) {
  return <div role="tooltip" className="pointer-events-none absolute z-10 min-w-32 -translate-x-1/2 -translate-y-full rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs shadow-lg" style={{ left: x, top: y - 8 }}>{children}</div>;
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
      {items.map((i) => <li key={i.label} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />{i.label}</li>)}
    </ul>
  );
}

function TableView({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer text-muted">Table view</summary>
      <div className="mt-1 max-h-56 overflow-auto"><table className="w-full"><thead><tr>{head.map((h) => <th key={h} className="px-2 py-1 text-start font-medium text-muted">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((c, j) => <td key={j} className="px-2 py-1 tabular-nums">{c}</td>)}</tr>)}</tbody></table></div>
    </details>
  );
}

/** Multi-series line chart with a snapping crosshair. Same unit for every series (one axis). */
export function LineChart({ labels, series, fmt = "sar", height = 200 }: { labels: string[]; series: { name: string; values: number[]; dashed?: boolean }[]; fmt?: Fmt; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560, H = height, L = 52, R = 70, T = 10, B = 24;
  const f = fmtOf(fmt);
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const x = (i: number) => L + (labels.length < 2 ? 0 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const tickEvery = Math.ceil(labels.length / 6);
  // End labels: keep them at least 12px apart so close series stay readable.
  const ends = series.map((s, i) => ({ i, y: y(s.values.at(-1) ?? 0) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 12) ends[k].y = ends[k - 1].y + 12;
  const endY = (i: number) => ends.find((e) => e.i === i)!.y;
  return (
    <div>
      {series.length > 1 && <Legend items={series.map((s, i) => ({ label: s.name, color: SERIES[i] }))} />}
      <div className="relative mt-2" onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={series.map((s) => s.name).join(" and ")}
          onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setHover(Math.max(0, Math.min(labels.length - 1, Math.round(((px - L) / (W - L - R)) * (labels.length - 1))))); }}>
          {[0, 0.5, 1].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(max * t)} y2={y(max * t)} stroke={GRID} /><text x={L - 6} y={y(max * t) + 3} textAnchor="end" fontSize="10" fill={INK2}>{f(max * t)}</text></g>)}
          {labels.map((l, i) => i % tickEvery === 0 && <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill={INK2}>{l}</text>)}
          {series.map((s, si) => (
            <g key={s.name}>
              <path d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("")} fill="none" stroke={SERIES[si]} strokeWidth="2" strokeDasharray={s.dashed ? "5 4" : undefined} strokeLinejoin="round" />
              <text x={x(s.values.length - 1) + 6} y={endY(si) + 3} fontSize="10" fill="#141922">{s.name}</text>
            </g>
          ))}
          {hover !== null && <>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#141922" strokeOpacity=".35" />
            {series.map((s, si) => <circle key={si} cx={x(hover)} cy={y(s.values[hover])} r="4" fill={SERIES[si]} stroke="#fff" strokeWidth="2" />)}
          </>}
        </svg>
        {hover !== null && (
          <Tip x={`${(x(hover) / W) * 100}%`} y={0}>
            <p className="font-semibold">{labels[hover]}</p>
            {series.map((s, si) => <p key={s.name} className="flex items-center justify-between gap-3"><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: SERIES[si] }} />{s.name}</span><b className="tabular-nums">{f(s.values[hover])}</b></p>)}
          </Tip>
        )}
      </div>
      <TableView head={["Period", ...series.map((s) => s.name)]} rows={labels.map((l, i) => [l, ...series.map((s) => f(s.values[i]))])} />
    </div>
  );
}

/** Stacked vertical bars (parts of one total per period). */
export function StackedBars({ labels, series, fmt = "num", height = 200 }: { labels: string[]; series: { name: string; values: number[] }[]; fmt?: Fmt; height?: number }) {
  const [hover, setHover] = useState<{ i: number; s: number; cx: number; cy: number } | null>(null);
  const W = 560, H = height, L = 58, R = 8, T = 10, B = 24;
  const f = fmtOf(fmt);
  const live = series.filter((s) => s.values.some((v) => v > 0));
  const totals = labels.map((_, i) => live.reduce((a, s) => a + s.values[i], 0));
  const max = niceMax(Math.max(1, ...totals));
  const bw = (W - L - R) / labels.length;
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const tickEvery = Math.ceil(labels.length / 6);
  return (
    <div>
      {live.length > 1 && <Legend items={live.map((s) => ({ label: s.name, color: SERIES[series.indexOf(s)] }))} />}
      <div className="relative mt-2" onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Stacked bars: ${live.map((s) => s.name).join(", ")}`}>
          {[0, 0.5, 1].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(max * t)} y2={y(max * t)} stroke={GRID} /><text x={L - 6} y={y(max * t) + 3} textAnchor="end" fontSize="10" fill={INK2}>{f(max * t)}</text></g>)}
          {labels.map((l, i) => {
            let base = 0;
            return (
              <g key={i}>
                {live.map((s) => {
                  const v = s.values[i]; if (!v) return null;
                  const y1 = y(base + v), y0 = y(base); base += v;
                  const si = series.indexOf(s);
                  return <rect key={s.name} x={L + i * bw + bw * 0.18} width={bw * 0.64} y={y1} height={Math.max(0, y0 - y1 - 2)} rx="2" fill={SERIES[si]} tabIndex={0}
                    onPointerEnter={() => setHover({ i, s: si, cx: L + i * bw + bw / 2, cy: y1 })} onFocus={() => setHover({ i, s: si, cx: L + i * bw + bw / 2, cy: y1 })} />;
                })}
                {i % tickEvery === 0 && <text x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill={INK2}>{l}</text>}
              </g>
            );
          })}
        </svg>
        {hover && <Tip x={`${(hover.cx / W) * 100}%`} y={0}><p className="font-semibold">{labels[hover.i]}</p><p><b className="tabular-nums">{f(series[hover.s].values[hover.i])}</b> {series[hover.s].name}</p><p className="text-muted">Total {f(totals[hover.i])}</p></Tip>}
      </div>
      <TableView head={["Period", ...live.map((s) => s.name), "Total"]} rows={labels.map((l, i) => [l, ...live.map((s) => f(s.values[i])), f(totals[i])])} />
    </div>
  );
}

/** Part-to-whole for up to five slices; centre shows the total, every slice is labelled with its share. */
export function Donut({ slices, centre }: { slices: { label: string; value: number; color: string }[]; centre: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = slices.reduce((a, s) => a + s.value, 0) || 1;
  let a0 = -Math.PI / 2;
  const R = 70, r = 46, C = 90;
  const arc = (a: number, b: number) => {
    const p = (ang: number, rad: number) => `${C + rad * Math.cos(ang)},${C + rad * Math.sin(ang)}`;
    const large = b - a > Math.PI ? 1 : 0;
    return `M${p(a, R)}A${R},${R} 0 ${large} 1 ${p(b, R)}L${p(b, r)}A${r},${r} 0 ${large} 0 ${p(a, r)}Z`;
  };
  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 180 180" className="w-40 shrink-0" role="img" aria-label={slices.map((s) => `${s.label} ${s.value}`).join(", ")}>
        {slices.map((s, i) => {
          if (!s.value) return null;
          const a1 = a0 + (s.value / total) * Math.PI * 2;
          const d = arc(a0, Math.min(a1, a0 + Math.PI * 2 - 0.0001));
          a0 = a1;
          return <path key={s.label} d={d} fill={s.color} stroke="#fff" strokeWidth="2" opacity={hover === null || hover === i ? 1 : 0.45} tabIndex={0} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />;
        })}
        <text x={C} y={C - 2} textAnchor="middle" fontSize="22" fontWeight="600" fill="#141922">{hover === null ? centre : slices[hover].value}</text>
        <text x={C} y={C + 16} textAnchor="middle" fontSize="10" fill={INK2}>{hover === null ? "total" : slices[hover].label}</text>
      </svg>
      <ul className="grid gap-1.5 text-sm">
        {slices.map((s) => <li key={s.label} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} /><span className="w-24">{s.label}</span><b className="tabular-nums">{s.value}</b><span className="text-xs text-muted">{Math.round((s.value / total) * 100)}%</span></li>)}
      </ul>
    </div>
  );
}

/** Horizontal bars for ranked categories; one hue, values labelled at the bar end. Optional link per row (drill-down). */
export function HBars({ items, fmt = "sar", color = SERIES[0] }: { items: { label: string; value: number; href?: string; note?: string }[]; fmt?: Fmt; color?: string }) {
  const f = fmtOf(fmt);
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="grid gap-1.5" role="list">
      {items.map((i) => {
        const bar = <div className="relative h-5 flex-1 rounded-sm bg-canvas"><div className="h-5 rounded-e" style={{ width: `${(i.value / max) * 100}%`, background: color }} title={`${i.label}: ${f(i.value)}`} /></div>;
        const row = <><span className="w-28 shrink-0 truncate text-xs">{i.label}</span>{bar}<span className="w-20 shrink-0 text-end text-xs font-semibold tabular-nums">{f(i.value)}</span></>;
        return <li key={i.label} className="flex items-center gap-2">{i.href ? <Link href={i.href} className="flex flex-1 items-center gap-2 hover:opacity-80">{row}</Link> : row}</li>;
      })}
    </ul>
  );
}

/** Site × day heatmap on a single-hue sequential ramp. */
export function Heatmap({ rows, cols, values, rowHrefs }: { rows: string[]; cols: string[]; values: number[][]; rowHrefs?: Record<string, string> }) {
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null);
  const max = Math.max(1, ...values.flat());
  const shade = (v: number) => (v === 0 ? SEQ[0] : SEQ[Math.min(SEQ.length - 1, 1 + Math.floor((v / max) * (SEQ.length - 2)))]);
  return (
    <div className="relative" onPointerLeave={() => setHover(null)}>
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: `3.5rem repeat(${cols.length}, minmax(0, 1fr))` }}>
        <span />
        {cols.map((c, i) => <span key={c} className="text-center text-[9px] text-muted">{i % 2 === 0 ? c.slice(8) : ""}</span>)}
        {rows.map((r, ri) => (
          <div key={r} className="contents">
            {rowHrefs?.[r] ? <Link href={rowHrefs[r]} className="font-mono text-xs font-semibold text-brand-600 hover:underline">{r}</Link> : <span className="font-mono text-xs">{r}</span>}
            {cols.map((c, ci) => <span key={c} tabIndex={0} aria-label={`${r} ${c}: ${values[ri][ci]} inspections`} className="h-5 rounded-[3px]" style={{ background: shade(values[ri][ci]) }}
              onPointerEnter={() => setHover({ r: ri, c: ci })} onFocus={() => setHover({ r: ri, c: ci })} />)}
          </div>
        ))}
      </div>
      {hover && <p className="mt-2 text-xs"><b>{values[hover.r][hover.c]}</b> inspections · {rows[hover.r]} · {cols[hover.c]}</p>}
      {!hover && <div className="mt-2 flex items-center gap-1 text-[10px] text-muted">0 {SEQ.map((c) => <span key={c} className="h-2 w-4 rounded-sm" style={{ background: c }} />)} {max} per day</div>}
    </div>
  );
}
