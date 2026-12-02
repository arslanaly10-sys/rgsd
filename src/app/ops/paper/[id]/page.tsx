import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, Flash, PageHeader, Pill } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { rows, withUser } from "@/lib/db";
import { ocrDocument, THRESHOLD } from "@/lib/ocr";
import { ocrApplyAction, ocrRejectAction } from "@/lib/actions/ocr";

export const dynamic = "force-dynamic";

const COLS: Record<string, string[]> = { timesheet: ["employee_no", "name", "trade", "hours"], delivery_note: ["item", "qty", "uom"], permit: ["permit_no", "kind", "valid_from", "valid_to"], inspection_form: ["tag_no", "result", "notes"], unknown: [] };
const field = "w-full rounded border px-1.5 py-1 text-sm";

export default async function Review({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const s = await requireSession("staff");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await ocrDocument(s, id);
  if (!d) notFound();
  const projects = await withUser(s, (db) => rows<{ id: string; ref: string; name: string }>(db, "select id, ref, name from projects where status = 'active' order by ref"));
  const x = d.extracted;
  const cols = COLS[d.kind] ?? Object.keys(x.rows[0]?.cells ?? {});
  const open = d.status === "needs_review";
  const low = (c?: { confidence: number }) => !!c && c.confidence < THRESHOLD;
  const cls = (c?: { confidence: number }) => `${field} ${low(c) ? "border-tag-red bg-tag-red-bg" : "border-line bg-panel"}`;
  return (
    <div className="grid gap-4" dir="ltr" lang="en">
      <PageHeader title={`Check: ${d.file_name}`} sub={`Read as ${d.kind.replace("_", " ")} · ${x.mode === "mock" ? "sample reading (AI demo mode)" : x.model} · photo quality ${x.quality}`} actions={<Link href="/ops/paper" className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm">← All scans</Link>} />
      <Flash msg={(await searchParams).msg} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Original">{d.mime === "application/pdf" ? <iframe src={`/api/ocr/${d.id}`} title="Scan" className="h-[640px] w-full rounded border border-line" /> : <img src={`/api/ocr/${d.id}`} alt="Scanned document" className="w-full rounded border border-line" />}</Card>
        <Card title={open ? "What was read: correct anything highlighted" : `Applied · ${d.applied_rows ?? 0} rows`} action={<Pill tone={open ? "brand" : "green"}>{d.status.replace("_", " ")}</Pill>}>
          <form action={ocrApplyAction} className="grid gap-3" data-ocr-review>
            <input type="hidden" name="id" value={d.id} />
            <div className="grid gap-2 md:grid-cols-3">
              <label className="grid gap-1 text-xs text-muted">Project{low(x.header.project_ref) && <span className="text-tag-red">read as “{x.header.project_ref?.value}”</span>}
                <select name="project" defaultValue={d.project_id ?? ""} required disabled={!open} className={`${field} border-line bg-panel text-ink`}><option value="">Choose…</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.ref} · {p.name.split(" · ")[0]}</option>)}</select></label>
              <label className="grid gap-1 text-xs text-muted">Date <input name="date" defaultValue={x.header.date?.value ?? ""} disabled={!open} className={cls(x.header.date)} /></label>
              <label className="grid gap-1 text-xs text-muted">Document no. <input name="doc_no" defaultValue={x.header.document_no?.value ?? ""} disabled={!open} className={cls(x.header.document_no)} /></label>
            </div>
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{cols.map((c) => <th key={c} className="px-1 pb-1 text-left text-xs font-medium capitalize text-muted">{c.replace("_", " ")}</th>)}</tr></thead>
              <tbody>{x.rows.map((r, i) => (
                <tr key={i}>{cols.map((c) => (
                  <td key={c} className="p-1"><input name={`r${i}_${c}`} defaultValue={r.cells[c]?.value ?? ""} disabled={!open} className={cls(r.cells[c])} data-low={low(r.cells[c]) ? "1" : undefined} title={r.cells[c] ? `${Math.round(r.cells[c].confidence * 100)}% sure` : "not read"} /></td>
                ))}</tr>
              ))}</tbody></table></div>
            <p className="text-xs text-muted">Red fields were read with less than {Math.round(THRESHOLD * 100)}% confidence. Nothing is applied until you press Apply.</p>
            {open && <div className="flex gap-2"><button className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">Apply to project</button>
              <button formAction={ocrRejectAction} formNoValidate className="rounded-lg border border-line px-4 py-2 text-sm">Reject</button></div>}
          </form>
        </Card>
      </div>
    </div>
  );
}
