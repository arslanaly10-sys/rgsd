import { Card, Flash, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { rows, withUser } from "@/lib/db";
import { intakeAction } from "@/lib/actions/intake";

export const dynamic = "force-dynamic";
export const metadata = { title: "Daily intake" };

const KIND: Record<string, string> = { timesheet: "Timesheet", work_done: "Work done", materials: "Materials", delivery: "Delivery notes", unknown: "Not recognised" };

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string; batches?: string }> }) {
  const s = await requireSession("staff");
  const q = await searchParams;
  const open = (q.batches ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/.test(x));
  const list = await withUser(s, (db) => rows<{ id: string; file_name: string; kind: string; status: string; rows: number; accepted: number; rejected: number; log: { row: number; status: string; message: string; project?: string }[]; created_at: string; by: string | null }>(db,
    "select b.*, p.full_name by from intake_batches b left join profiles p on p.id = b.uploaded_by order by b.created_at desc limit 20"));
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Daily intake" sub="Drop today's timesheets, work done, materials and delivery notes as Excel or CSV. Each row is matched to its project by project number, job number or PO, and appears in that customer's portal. No Oracle connection needed." />
      <Flash msg={q.msg} />
      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Card title="Upload the day's files">
          <form action={intakeAction} encType="multipart/form-data" className="grid gap-3" data-intake-form>
            <input type="file" name="files" multiple required accept=".csv,.xlsx" aria-label="Daily files" className="rounded-lg border border-dashed border-line bg-canvas p-6 text-sm" />
            <div className="flex items-center gap-3"><button className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">Read and apply</button><span className="text-xs text-muted">Up to 10 files, 10 MB each. Rows that can&apos;t be matched are listed with the reason; nothing else is held back.</span></div>
          </form>
        </Card>
        <Card title="What each file needs">
          <div className="scroll"><table className="w-full text-sm"><tbody>
            {[["timesheet", "Project No, Date, Employee No, Name, Trade, Hours"], ["work_done", "Project No, Date, Area, Qty, (Stage), (Notes)"], ["materials", "Project No, Date, Item, Qty, UOM, (Status)"], ["delivery", "Project No, Date, DN No, Item, Qty, UOM, (Direction)"]].map(([k, cols]) => (
              <tr key={k} className="border-t border-line first:border-0"><td className="py-1.5 pe-2 font-semibold">{KIND[k]}</td><td className="py-1.5 text-xs text-muted">{cols}</td><td className="py-1.5 text-end"><a href={`/api/intake/template/${k}`} className="text-xs font-semibold text-brand-600">Template</a></td></tr>
            ))}
          </tbody></table></div>
          <p className="mt-2 text-xs text-muted">Column names can vary (Job No, PO, Qty/Quantity, Hrs…) and come in any order. Dates as YYYY-MM-DD or DD/MM/YYYY. Contracts, invoices and certificates are shared from each project&apos;s Shared folder tab.</p>
        </Card>
      </div>
      <Card title="Recent files">
        <Table minWidth={760} head={["When", "File", "Read as", "Rows", "Applied", "Need fixing", "Projects", "By"]} empty={list.length ? undefined : "No files yet."}>
          {list.map((b) => (
            <tr key={b.id} data-batch={b.kind} className={open.includes(b.id) ? "bg-brand-50" : ""}>
              <Td className="whitespace-nowrap text-xs">{new Date(b.created_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</Td>
              <Td><Mono>{b.file_name}</Mono></Td><Td>{KIND[b.kind] ?? b.kind}</Td><Td>{b.rows}</Td><Td>{b.accepted}</Td>
              <Td>{b.rejected ? <Pill tone="red">{b.rejected}</Pill> : 0}</Td>
              <Td className="text-xs">{[...new Set(b.log.filter((x) => x.status === "ok").map((x) => x.project))].join(", ") || "—"}</Td><Td className="text-xs">{b.by}</Td>
            </tr>
          ))}
        </Table>
        {list.filter((b) => open.includes(b.id) && b.rejected).map((b) => (
          <div key={b.id} className="mt-3 rounded-lg bg-tag-red-bg p-3 text-sm" data-rejects>
            <p className="font-semibold">{b.file_name}: rows to fix</p>
            <ul className="mt-1 grid gap-0.5 text-xs">{b.log.filter((x) => x.status !== "ok").map((x, i) => <li key={i}>Row {x.row}{x.project ? ` (${x.project})` : ""}: {x.message}</li>)}</ul>
          </div>
        ))}
      </Card>
    </div>
  );
}
