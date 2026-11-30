import MAP from "@/lib/map-data.json";
import { geoMercator } from "d3-geo";
import Link from "next/link";
import { fmtDate, fmtSAR, type Loc } from "@/lib/format";
import type { Photo } from "@/lib/gallery";
import type { Area, ProjectSummary } from "@/lib/projects";
import { SERVICE_META, type ServiceLine } from "@/lib/service-lines";
import { health, ServiceChip, tx } from "../delivery/views";
import { Mono, Pill } from "../ui";

type Extras = { last_update: string | null; next_due: string | null; next_name: string | null; next_overdue: boolean; awaiting: number; rgs_pm: string | null; city: string | null; site_type: string | null; lat: number | null; lng: number | null };
type Cover = { url: string; kind: "illustration" | "photo"; caption: string } | undefined;

const TYPE: Record<string, [string, string]> = {
  offshore: ["Offshore", "بحري"], petrochemical: ["Industrial", "صناعي"], industrial: ["Industrial", "صناعي"], high_rise: ["Commercial / high-rise", "تجاري / أبراج"],
  marine: ["Marine", "بحري"], infrastructure: ["Infrastructure", "بنية تحتية"], entertainment: ["Entertainment", "ترفيه"],
};
export const siteTypeLabel = (t: string | null, l: Loc) => (t && TYPE[t] ? tx(l, ...TYPE[t]) : "");

/** Image with an honest badge: illustrations say so; real photos show who/when. */
export function ProjectImage({ url, kind, alt, className = "", badge = true, l }: { url: string; kind: "illustration" | "photo"; alt: string; className?: string; badge?: boolean; l: Loc }) {
  return (
    <div className={`relative overflow-hidden bg-line ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={alt} loading="lazy" className="h-full w-full object-cover" />
      {badge && <span className={`absolute bottom-2 end-2 rounded-md px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur ${kind === "illustration" ? "bg-ink/70" : "bg-tag-green/85"}`}>{kind === "illustration" ? tx(l, "Illustrative image", "صورة توضيحية") : tx(l, "Site photo", "صورة من الموقع")}</span>}
    </div>
  );
}

const STATUS: Record<string, [string, string, "green" | "brand" | "neutral"]> = { active: ["In execution", "قيد التنفيذ", "green"], mobilising: ["Mobilising", "قيد التجهيز", "brand"], completed: ["Completed", "مكتمل", "neutral"], on_hold: ["On hold", "متوقف", "neutral"] };

export function ProjectGrid({ list, covers, extras, base, l }: { list: ProjectSummary[]; covers: Record<string, Cover>; extras: Record<string, Extras>; base: string; l: Loc }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {list.map((p) => {
        const c = covers[p.id], e = extras[p.id], h = health(p), st = STATUS[p.status] ?? STATUS.active;
        const pct = Math.round(p.stage_pct);
        return (
          <Link key={p.id} href={`${base}/projects/${p.id}`} data-project={p.ref} className="group overflow-hidden rounded-2xl border border-line bg-panel transition hover:border-brand hover:shadow-md">
            {c ? <ProjectImage url={c.url} kind={c.kind} alt={c.caption} className="aspect-[16/7]" l={l} /> : <div className="aspect-[16/7] bg-canvas" />}
            <div className="grid gap-3 p-4">
              <div className="flex flex-wrap items-center gap-1.5"><Mono>{p.ref}</Mono><Pill tone={st[2]}>{tx(l, st[0], st[1])}</Pill>{h.tone !== "green" ? <Pill tone={h.tone === "red" ? "red" : "yellow"}>{tx(l, h.en, h.ar)}</Pill> : <Pill tone="green">{tx(l, "On track", "في المسار")}</Pill>}</div>
              <div>
                <div className="text-lg font-semibold leading-snug">{l === "ar" && p.name_ar ? p.name_ar : p.name.split(" · ")[0]}</div>
                <div className="mt-0.5 flex items-center gap-1 text-sm text-muted"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>{e?.city ?? "—"}{e?.site_type ? ` · ${siteTypeLabel(e.site_type, l)}` : ""}</div>
              </div>
              <div className="flex flex-wrap gap-1.5">{p.service_lines.map((x) => <ServiceChip key={x} line={x} l={l} />)}</div>
              <div>
                <div className="mb-1 flex justify-between text-sm"><span className="text-muted">{tx(l, "Progress", "التقدم")}</span><span className="font-semibold tabular">{pct}%</span></div>
                <div className="h-2 rounded-full bg-line"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-3 text-xs">
                <div><dt className="text-muted">{tx(l, "Last update", "آخر تحديث")}</dt><dd className="font-semibold">{e?.last_update ? fmtDate(e.last_update, l) : "—"}</dd></div>
                <div><dt className="text-muted">{tx(l, "Next committed date", "الموعد الملتزم التالي")}</dt><dd className={`font-semibold ${e?.next_overdue ? "text-tag-red" : ""}`}>{e?.next_due ? fmtDate(e.next_due, l) : "—"}</dd></div>
                <div><dt className="text-muted">{tx(l, "Next action owner", "المسؤول عن الإجراء التالي")}</dt><dd className="font-semibold">{e && e.awaiting > 0 ? tx(l, "Customer", "العميل") : `RGS · ${e?.rgs_pm ?? "—"}`}</dd></div>
                <div><dt className="text-muted">{tx(l, "Awaiting customer", "بانتظار العميل")}</dt><dd className="font-semibold tabular">{e?.awaiting ?? 0}</dd></div>
              </dl>
            </div>
          </Link>
        );
      })}
    </div>
  );
}

/** Progress per service: stage-weighted, each service weighted by its share of the BOQ value ("% of effort"). */
export function servicePackages(areas: Area[]) {
  const total = areas.reduce((t, a) => t + a.boq_qty * a.rate, 0) || 1;
  const lines = [...new Set(areas.map((a) => a.service_line))];
  return lines.map((line) => {
    const mine = areas.filter((a) => a.service_line === line);
    const v = mine.reduce((t, a) => t + a.boq_qty * a.rate, 0);
    const pct = v ? mine.reduce((t, a) => t + a.stage_pct * a.boq_qty * a.rate, 0) / v : 0;
    return { line, pct: Math.round(pct), weight: Math.round((v / total) * 100), value: v, areas: mine.length, done: mine.filter((a) => a.status === "complete").length };
  });
}

export function PackageRows({ areas, l }: { areas: Area[]; l: Loc }) {
  return (
    <ul className="grid gap-2">
      {servicePackages(areas).map((x) => (
        <li key={x.line} className="grid grid-cols-[minmax(0,1fr)_3.5rem_6.5rem] items-center gap-3 text-sm">
          <span><ServiceChip line={x.line} l={l} /></span>
          <span className="text-end font-semibold tabular">{x.pct}%</span>
          <span className="text-xs text-muted tabular">{x.weight}% {tx(l, "of effort", "من الجهد")}</span>
        </li>
      ))}
    </ul>
  );
}

/** Schematic site layout: each area is a block (or tank / rack) tinted by its service, filled by progress. */
export function SiteLayout({ areas, openFindings, l, href }: { areas: Area[]; openFindings: Record<string, number>; l: Loc; href?: (a: Area) => string }) {
  const placed = areas.filter((a) => a.layout);
  const H = Math.max(60, ...placed.map((a) => a.layout!.y + a.layout!.h + 6));
  return (
    <div>
      <svg viewBox={`0 0 100 ${H}`} className="w-full rounded-lg border border-line bg-canvas" role="img" aria-label={tx(l, "Schematic site layout", "مخطط الموقع")}>
        <defs><pattern id="grid" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="var(--color-line)" strokeWidth=".15" /></pattern></defs>
        <rect width="100" height={H} fill="url(#grid)" />
        {placed.map((a) => {
          const { x, y, w, h, shape } = a.layout!;
          const c = SERVICE_META[a.service_line as ServiceLine]?.accent ?? "#888";
          const pct = Math.round(a.stage_pct);
          const n = openFindings[a.id] ?? 0;
          const body = shape === "tank"
            ? <><circle cx={x + w / 2} cy={y + h / 2} r={Math.min(w, h) / 2} fill={`${c}22`} stroke={c} strokeWidth=".5" /><path d={`M${x + w / 2 - Math.min(w, h) / 2} ${y + h / 2} A ${Math.min(w, h) / 2} ${Math.min(w, h) / 2} 0 0 0 ${x + w / 2 + Math.min(w, h) / 2} ${y + h / 2}`} fill={`${c}55`} opacity={pct / 100} /></>
            : <><rect x={x} y={y} width={w} height={h} rx="1.2" fill={`${c}1f`} stroke={c} strokeWidth=".5" /><rect x={x} y={y + h - 1.6} width={(w * pct) / 100} height="1.6" rx=".6" fill={c} /></>;
          const g = (
            <g key={a.id} data-area={a.code}>
              {body}
              {shape === "tank" ? <>
                <text x={x + w / 2} y={y + h / 2 - 0.4} fontSize="2.4" fontWeight="600" textAnchor="middle" fill="var(--color-ink)">{a.code}</text>
                <text x={x + w / 2} y={y + h / 2 + 2.8} fontSize="2.4" fontWeight="700" textAnchor="middle" fill={c}>{pct}%</text>
                <text x={x + w / 2} y={y + h + 2.6} fontSize="2" textAnchor="middle" fill="var(--color-muted)">{(l === "ar" && a.name_ar ? a.name_ar : a.name).slice(0, 24)}</text>
              </> : <>
                <text x={x + 1.4} y={y + 3.6} fontSize="2.4" fontWeight="600" fill="var(--color-ink)">{a.code}</text>
                <text x={x + 1.4} y={y + 6.6} fontSize="2" fill="var(--color-muted)">{(l === "ar" && a.name_ar ? a.name_ar : a.name).slice(0, Math.max(10, Math.floor(w * 0.9)))}</text>
                <text x={x + w - 1.4} y={y + 3.6} fontSize="2.4" fontWeight="700" textAnchor="end" fill={c}>{pct}%</text>
              </>}
              {n > 0 && <g><circle cx={x + w - 2.4} cy={y + h - 4.6} r="2" fill="var(--color-tag-red)" /><text x={x + w - 2.4} y={y + h - 3.9} fontSize="2.2" fontWeight="700" textAnchor="middle" fill="#fff">{n}</text></g>}
            </g>
          );
          return href ? <a key={a.id} href={href(a)}>{g}</a> : g;
        })}
        <text x="96" y="5" fontSize="2.6" textAnchor="end" fill="var(--color-muted)">N ↑</text>
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
        {[...new Set(areas.map((a) => a.service_line))].map((x) => <ServiceChip key={x} line={x} l={l} />)}
        <span className="inline-flex items-center gap-1"><span className="inline-block size-3 rounded-full bg-tag-red" /> {tx(l, "Open corrective actions", "إجراءات تصحيحية مفتوحة")}</span>
      </div>
      <p className="mt-1 text-xs text-muted">{tx(l, "Schematic layout for orientation only; not to scale.", "مخطط توضيحي للتوجيه فقط؛ ليس بمقياس رسم.")}</p>
    </div>
  );
}

const STAGE: Record<string, [string, string]> = { before: ["Before", "قبل"], during: ["During", "أثناء"], after: ["After", "بعد"] };
export const stageLabel = (s: string | null, l: Loc) => (s && STAGE[s] ? tx(l, ...STAGE[s]) : "");

export function PhotoCard({ ph, l, children }: { ph: Photo; l: Loc; children?: React.ReactNode }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-line bg-panel" data-photo={ph.kind}>
      <a href={ph.url} target="_blank" rel="noreferrer"><ProjectImage url={ph.url} kind={ph.kind} alt={ph.caption} className="aspect-[16/10]" l={l} /></a>
      <figcaption className="grid gap-1 p-3 text-sm">
        <span className="font-medium leading-snug">{l === "ar" && ph.caption_ar ? ph.caption_ar : ph.caption}</span>
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          {ph.service_line && <ServiceChip line={ph.service_line} l={l} />}{ph.stage && <Pill>{stageLabel(ph.stage, l)}</Pill>}{ph.area_code && <Mono>{ph.area_code}</Mono>}
          {ph.taken_on && <span>{fmtDate(ph.taken_on, l)}</span>}{!ph.visible_to_client && <Pill tone="yellow">{tx(l, "RGS only", "داخلي")}</Pill>}
        </span>
        {ph.credit && <span className="text-[11px] text-muted">{ph.credit}</span>}
        {children}
      </figcaption>
    </figure>
  );
}

/** Before / after pair for one area, side by side. */
export function BeforeAfter({ before, after, l }: { before: Photo; after: Photo; l: Loc }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {[before, after].map((p, i) => (
        <div key={p.id} className="relative"><ProjectImage url={p.url} kind={p.kind} alt={p.caption} className="aspect-[16/10] rounded-lg" l={l} badge={i === 1} />
          <span className="absolute start-2 top-2 rounded bg-white/90 px-1.5 py-0.5 text-[11px] font-semibold">{i === 0 ? tx(l, "Before", "قبل") : tx(l, "After", "بعد")}</span></div>
      ))}
    </div>
  );
}

// ───────────────────────── Map of the Kingdom ─────────────────────────
// Real borders and coastlines (Natural Earth 1:50m via world-atlas), projected once by scripts/gen-map.ts.

const proj = geoMercator().scale(MAP.scale).translate(MAP.translate as [number, number]);
const px = (lon: number, lat: number) => proj([lon, lat]) ?? [0, 0];
const CITIES: [string, string, number, number][] = [["Riyadh", "الرياض", 46.72, 24.71], ["Jeddah", "جدة", 39.17, 21.54], ["Makkah", "مكة المكرمة", 39.83, 21.42], ["Madinah", "المدينة المنورة", 39.61, 24.47], ["Dammam", "الدمام", 50.1, 26.43], ["Jubail", "الجبيل", 49.66, 27.01], ["Khobar", "الخبر", 50.21, 26.28], ["Tabuk", "تبوك", 36.57, 28.38], ["Abha", "أبها", 42.5, 18.22], ["Yanbu", "ينبع", 38.06, 24.09], ["Rabigh", "رابغ", 39.03, 22.8], ["Hail", "حائل", 41.69, 27.52], ["Jazan", "جازان", 42.55, 16.89], ["NEOM", "نيوم", 35.2, 28.0], ["Ras Tanura", "رأس تنورة", 50.16, 26.64], ["Karan field", "حقل كران", 49.8, 27.7]];
// Label offsets that keep neighbouring cities apart.
const LABEL: Record<string, [number, number, "start" | "end"]> = { Jeddah: [-14, 5, "end"], Makkah: [14, 18, "start"], Rabigh: [-14, 4, "end"], Jubail: [-14, 4, "end"], Khobar: [14, 18, "start"], Dammam: [14, 4, "start"], "Karan field": [14, -6, "start"], "Ras Tanura": [14, 4, "start"] };

export function KsaMap({ pins, selected, base, l }: { pins: { city: string; count: number; lat: number; lng: number; lines: string[] }[]; selected?: string; base: string; l: Loc }) {
  const ksa = MAP.countries.find((c) => c.id === "682")!;
  return (
    <svg viewBox={`0 0 ${MAP.W} ${MAP.H}`} className="w-full rounded-lg" role="img" aria-label={tx(l, "Map of RGS projects in Saudi Arabia", "خريطة مشاريع RGS في المملكة")}>
      <defs>
        <linearGradient id="sea" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#bcd9ea" /><stop offset="1" stopColor="#9cc4dc" /></linearGradient>
        <radialGradient id="sand" cx="55%" cy="45%" r="70%"><stop offset="0" stopColor="#f3e3c3" /><stop offset=".55" stopColor="#ead3a6" /><stop offset="1" stopColor="#dcbf8a" /></radialGradient>
        <filter id="relief" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="4" seed="7" result="n" /><feDiffuseLighting in="n" lightingColor="#fff" surfaceScale="2.2" result="l"><feDistantLight azimuth="315" elevation="55" /></feDiffuseLighting><feComposite in="l" in2="SourceGraphic" operator="in" /></filter>
        <filter id="shadow" x="-5%" y="-5%" width="110%" height="110%"><feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#5a4a2a" floodOpacity=".25" /></filter>
        <clipPath id="ksaclip"><path d={ksa.d} /></clipPath>
      </defs>
      <rect width={MAP.W} height={MAP.H} fill="url(#sea)" />
      <path d={MAP.graticule} fill="none" stroke="#ffffff" strokeOpacity=".35" strokeWidth=".7" />
      {MAP.countries.filter((c) => c.id !== "682").map((c) => <path key={c.id} d={c.d} fill="#e9e4da" stroke="#c9bfae" strokeWidth=".8" />)}
      <g filter="url(#shadow)"><path d={ksa.d} fill="url(#sand)" stroke="#a8875a" strokeWidth="1.4" /></g>
      <rect width={MAP.W} height={MAP.H} clipPath="url(#ksaclip)" filter="url(#relief)" opacity=".22" style={{ mixBlendMode: "multiply" }} />
      {MAP.countries.filter((c) => c.en && c.id !== "682" && c.id !== "048" && c.cx > 20 && c.cx < MAP.W - 20 && c.cy > 20 && c.cy < MAP.H - 20).map((c) => <text key={c.id} x={c.cx} y={c.cy} fontSize="13" textAnchor="middle" fill="#8f8573" letterSpacing="1.5">{(l === "ar" ? c.ar : c.en).toUpperCase()}</text>)}
      {(() => { const [x, y] = px(37.5, 22.6); return <text x={x} y={y} fontSize="15" fill="#5d8aa6" fontStyle="italic" transform={`rotate(-55 ${x} ${y})`}>{tx(l, "Red Sea", "البحر الأحمر")}</text>; })()}
      {(() => { const [x, y] = px(51.3, 27.3); return <text x={x} y={y} fontSize="15" fill="#5d8aa6" fontStyle="italic" transform={`rotate(-38 ${x} ${y})`}>{tx(l, "Arabian Gulf", "الخليج العربي")}</text>; })()}
      {(() => { const [x, y] = px(45.6, 23.2); return <text x={x} y={y} fontSize="20" textAnchor="middle" fill="#a8875a" fillOpacity=".55" letterSpacing="6" fontWeight="600">{tx(l, "SAUDI ARABIA", "المملكة العربية السعودية")}</text>; })()}
      {CITIES.filter(([en, , lon, lat]) => { const [x, y] = px(lon, lat); return !pins.some((p) => { const [a, b] = px(p.lng, p.lat); return p.city === en || Math.hypot(a - x, b - y) < 45; }); }).map(([en, ar, lon, lat]) => { const [x, y] = px(lon, lat); return <g key={en}><circle cx={x} cy={y} r="3" fill="#7a6a4f" /><text x={x + 6} y={y + 4} fontSize="12" fill="#6f604a">{l === "ar" ? ar : en}</text></g>; })}
      {pins.map((p) => {
        const [x, y] = px(p.lng, p.lat);
        const on = selected === p.city;
        const cityAr = CITIES.find(([en]) => en === p.city)?.[1];
        const [dx, dy, anchor] = LABEL[p.city] ?? [14, -10, "start"];
        return (
          <a key={p.city} href={`${base}/map?city=${encodeURIComponent(p.city)}`} data-pin={p.city}>
            <circle cx={x} cy={y} r={on ? 20 : 14 + Math.min(8, p.count * 2)} fill="#f9441a" opacity={on ? 0.3 : 0.18} />
            <path d={`M${x} ${y + 1} c-7 -9 -11 -13 -11 -19 a11 11 0 1 1 22 0 c0 6 -4 10 -11 19z`} fill="#f9441a" stroke="#fff" strokeWidth="2" />
            <text x={x} y={y - 14} fontSize="11" fontWeight="700" textAnchor="middle" fill="#fff">{p.count}</text>
            <text x={x + dx} y={y + dy} textAnchor={anchor} fontSize="16" fontWeight="700" fill="#141922" stroke="#f7ecd6" strokeWidth="4" paintOrder="stroke">{l === "ar" && cityAr ? cityAr : p.city}</text>
          </a>
        );
      })}
      {(() => { const [x0, y0] = px(54.2, 16.4), [x1] = px(54.2 + 500 / (111.32 * Math.cos((16.4 * Math.PI) / 180)), 16.4); return <g><rect x={x0 - 6} y={y0 - 16} width={x1 - x0 + 12} height="24" fill="#fff" fillOpacity=".7" rx="3" /><line x1={x0} y1={y0} x2={x1} y2={y0} stroke="#3c3c3c" strokeWidth="2" /><text x={(x0 + x1) / 2} y={y0 - 4} fontSize="10" textAnchor="middle" fill="#3c3c3c">500 km</text></g>; })()}
      <text x={MAP.W - 8} y={MAP.H - 8} fontSize="9" textAnchor="end" fill="#5b6b7a">Borders: Natural Earth</text>
    </svg>
  );
}

export function money(v: number, l: Loc) { return fmtSAR(v, l); }
