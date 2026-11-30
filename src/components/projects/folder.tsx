import Link from "next/link";
import { Card, Mono, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { CATEGORIES, FOLDER_GROUPS, projectFolder } from "@/lib/intake";
import { fileVisibilityAction, shareAction } from "@/lib/actions/intake";
import type { Loc } from "@/lib/format";

const tx = (l: Loc, en: string, ar: string) => (l === "ar" ? ar : en);
const size = (b: string | null) => (!b ? "" : Number(b) > 1048576 ? `${(Number(b) / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(Number(b) / 1024))} KB`);
const date = (d: string | null, l: Loc) => (d ? new Date(d).toLocaleDateString(l === "ar" ? "ar-SA" : "en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
const field = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";

/** One shared place per project: contract, daily site records, delivery notes and invoices, sign-offs and handover. */
export async function ProjectFolderTab({ s, projectId, back, l }: { s: Session; projectId: string; back: string; l: Loc }) {
  const d = await projectFolder(s, projectId);
  const staff = s.isStaff;
  const latestDay = d.latest[0]?.day ?? null;
  const people = d.latest.filter((x) => x.kind === "timesheet");
  const mats = d.latest.filter((x) => x.kind === "materials");
  const dels = d.latest.filter((x) => x.kind === "delivery");
  return (
    <div className="grid gap-4" data-folder>
      <Card title={latestDay ? tx(l, `On site · ${date(latestDay, l)}`, `في الموقع · ${date(latestDay, l)}`) : tx(l, "On site", "في الموقع")}>
        {latestDay ? (
          <div className="grid gap-4 lg:grid-cols-3">
            <section data-onsite="people"><h3 className="eyebrow mb-1">{tx(l, "Manpower", "القوى العاملة")} · {people.length} · {people.reduce((a, x) => a + Number(x.hours ?? 0), 0)} h</h3>
              <ul className="grid gap-0.5 text-sm">{people.slice(0, 12).map((x) => <li key={x.ref} className="flex justify-between gap-2"><span>{x.name ?? x.ref}<span className="text-xs text-muted"> · {x.trade}</span></span><span className="tabular-nums">{Number(x.hours)} h</span></li>)}</ul>
              {people.length > 12 && <p className="text-xs text-muted">+{people.length - 12} more</p>}</section>
            <section data-onsite="materials"><h3 className="eyebrow mb-1">{tx(l, "Materials on site", "المواد في الموقع")} · {mats.length}</h3>
              <ul className="grid gap-0.5 text-sm">{mats.map((x) => <li key={x.ref} className="flex justify-between gap-2"><span>{x.name}{x.status && x.status !== "on_site" && <Pill tone={x.status === "damaged" ? "red" : "neutral"}>{x.status.replace("_", " ")}</Pill>}</span><span className="tabular-nums">{Number(x.qty)} {x.uom}</span></li>)}</ul></section>
            <section data-onsite="deliveries"><h3 className="eyebrow mb-1">{tx(l, "Deliveries", "التسليمات")} · {dels.length}</h3>
              <ul className="grid gap-0.5 text-sm">{dels.map((x) => <li key={x.ref} className="flex justify-between gap-2"><span><Mono>{x.trade}</Mono> {x.name}</span><span className="tabular-nums">{x.status === "out" ? "−" : "+"}{Number(x.qty)} {x.uom}</span></li>)}</ul></section>
          </div>
        ) : <p className="text-sm text-muted">{tx(l, "No daily records yet. RGS uploads timesheets, materials and delivery notes each day.", "لا توجد سجلات يومية بعد.")}</p>}
        {d.days.length > 1 && (
          <div className="mt-4"><Table minWidth={480} head={[tx(l, "Day", "اليوم"), tx(l, "People", "الأفراد"), tx(l, "Hours", "الساعات"), tx(l, "Material lines", "بنود المواد"), tx(l, "Deliveries", "التسليمات")]}>
            {d.days.map((x) => <tr key={x.day}><Td className="whitespace-nowrap">{date(x.day, l)}</Td><Td>{x.people}</Td><Td>{Number(x.hours ?? 0)}</Td><Td>{x.materials}</Td><Td>{x.deliveries}</Td></tr>)}
          </Table></div>
        )}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        {FOLDER_GROUPS.map((g) => {
          const files = d.files.filter((f) => (g.cats as string[]).includes(f.category));
          return (
            <Card key={g.key} title={`${tx(l, g.en, g.ar)} · ${files.length}`}>
              <ul className="grid gap-2 text-sm" data-group={g.key}>
                {files.map((f) => (
                  <li key={f.id} className="flex items-start gap-2" data-file={f.category}>
                    <div className="min-w-0 flex-1">
                      <a href={`/api/project-files/${f.id}`} className="font-medium text-brand-600 hover:underline">{f.title}</a>
                      <p className="text-xs text-muted">{tx(l, CATEGORIES[f.category][0], CATEGORIES[f.category][1])} · {date(f.record_date ?? f.created_at, l)}{f.size_bytes ? ` · ${size(f.size_bytes)}` : ""}{staff && f.by ? ` · ${f.by}` : ""}{f.source === "intake" ? ` · ${tx(l, "daily file", "ملف يومي")}` : ""}</p>
                    </div>
                    {staff && <>
                      {!f.visible_to_client && <Pill>RGS only</Pill>}
                      <form action={fileVisibilityAction}><input type="hidden" name="id" value={f.id} /><input type="hidden" name="back" value={back} /><button className="text-xs text-muted hover:text-ink">{f.visible_to_client ? "Hide" : "Share"}</button></form>
                    </>}
                  </li>
                ))}
                {!files.length && <li className="text-muted">{tx(l, "Nothing shared yet.", "لا يوجد شيء بعد.")}</li>}
              </ul>
            </Card>
          );
        })}
      </div>

      {staff && (
        <Card title="Share a document with the customer">
          <form action={shareAction} encType="multipart/form-data" className="grid gap-2 md:grid-cols-[1fr_1fr_10rem]" data-share-form>
            <input type="hidden" name="project" value={projectId} /><input type="hidden" name="back" value={back} />
            <select name="category" aria-label="What it is" className={field} defaultValue="contract">{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select>
            <input name="title" placeholder="Title, e.g. Signed contract rev 2" aria-label="Title" className={field} />
            <input name="date" type="date" aria-label="Document date" className={field} />
            <input name="file" type="file" required accept=".pdf,.docx,.xlsx,.csv,.png,.jpg,.jpeg,.webp" aria-label="File" className={`${field} md:col-span-2`} />
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="visible" value="0" /> RGS only (don&apos;t share yet)</label>
            <div className="md:col-span-3 flex items-center gap-3"><button className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white">Share</button>
              <span className="text-xs text-muted">The customer is notified for contracts, invoices, delivery notes, sign-offs and handover certificates. Daily files come in through <Link href="/ops/intake" className="text-brand-600">Daily intake</Link>.</span></div>
          </form>
        </Card>
      )}
    </div>
  );
}
