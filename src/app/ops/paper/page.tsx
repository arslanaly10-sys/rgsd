import Link from "next/link";
import { Card, Flash, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { ocrQueue } from "@/lib/ocr";
import { ocrUploadAction } from "@/lib/actions/ocr";

export const dynamic = "force-dynamic";
export const metadata = { title: "Scan paper" };

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const s = await requireSession("staff");
  const list = await ocrQueue(s);
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Scan paper" sub="Photograph or scan paper timesheets, delivery notes and permits in the site office. AI reads them; you check anything it is unsure of; then it is applied to the project like a daily file." />
      <Flash msg={(await searchParams).msg} />
      <Card title="Upload a photo or scan">
        <form action={ocrUploadAction} encType="multipart/form-data" className="flex flex-wrap items-center gap-3" data-ocr-form>
          <input type="file" name="file" required accept="image/jpeg,image/png,image/webp,application/pdf" aria-label="Photo or scan" className="rounded-lg border border-dashed border-line bg-canvas p-4 text-sm" />
          <button className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">Read it</button>
          <span className="text-xs text-muted">English or Arabic, printed or handwritten. Up to 12 MB.</span>
        </form>
      </Card>
      <Card title="Documents">
        <Table minWidth={720} head={["When", "File", "Read as", "Project", "Needs checking", "Status", ""]} empty={list.length ? undefined : "Nothing scanned yet."}>
          {list.map((d) => (
            <tr key={d.id} data-ocr={d.status}>
              <Td className="whitespace-nowrap text-xs">{new Date(d.created_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</Td>
              <Td><Mono>{d.file_name}</Mono></Td><Td>{d.kind.replace("_", " ")}</Td><Td>{d.ref ? <Mono>{d.ref}</Mono> : "—"}</Td>
              <Td>{d.status === "needs_review" && d.low_confidence ? <Pill tone="yellow">{d.low_confidence} value(s)</Pill> : "—"}</Td>
              <Td><Pill tone={d.status === "applied" ? "green" : d.status === "rejected" ? "neutral" : "brand"}>{d.status === "applied" ? `applied · ${d.applied_rows} rows` : d.status.replace("_", " ")}</Pill></Td>
              <Td><Link href={`/ops/paper/${d.id}`} className="text-xs font-semibold text-brand-600">{d.status === "needs_review" ? "Review" : "Open"}</Link></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
