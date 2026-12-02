import { Card, Flash, PageHeader, Pill, Table, Td } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { rows, withUser } from "@/lib/db";
import { EXPORTS, IMPORTS } from "@/lib/oracle";
import { estimateImportAction, oracleImportAction } from "@/lib/actions/oracle";

export const dynamic = "force-dynamic";
export const metadata = { title: "Oracle EBS file exchange" };
const field = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const s = await requireSession("staff");
  const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10), weekAgo = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
  const { runs, clients } = await withUser(s, async (db) => ({
    runs: await rows<{ entity: string; direction: string; records: number; ok: number; failed: number; started_at: string; log: { ref: string; status: string; message: string }[] }>(db,
      "select r.entity, r.direction, r.records, r.ok, r.failed, r.started_at, r.log from connector_runs r join connectors c on c.id = r.connector_id where c.kind = 'oracle_ebs' order by r.started_at desc limit 10"),
    clients: await rows<{ id: string; name: string }>(db, "select id, name from client_companies where kind = 'client' order by name"),
  }));
  const last = runs[0];
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Oracle EBS file exchange" sub="Stage 2 without opening Oracle: OneSite produces files in Oracle's open-interface format each night, and loads Oracle's own exports back. Group IT schedules both over SFTP; here you can run them by hand." />
      <Flash msg={(await searchParams).msg} />
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="OneSite → Oracle">
          <form action="/api/oracle/export/timesheets" className="grid gap-2" data-export-form>
            <div className="grid grid-cols-2 gap-2"><input type="date" name="from" defaultValue={weekAgo} aria-label="From" className={field} /><input type="date" name="to" defaultValue={today} aria-label="To" className={field} /></div>
            {Object.entries(EXPORTS).map(([k, v]) => <button key={k} formAction={`/api/oracle/export/${k}`} className="rounded-lg border border-line px-3 py-1.5 text-start text-sm" data-export={k}>⬇ {v.label}</button>)}
          </form>
          <p className="mt-2 text-xs text-muted">Timesheets include only lines in diaries approved by both sides.</p>
        </Card>
        <Card title="Oracle → OneSite">
          <form action={oracleImportAction} encType="multipart/form-data" className="grid gap-2" data-import-form>
            <select name="kind" aria-label="File" className={field}>{Object.entries(IMPORTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
            <input type="file" name="file" accept=".csv,text/csv" required aria-label="Oracle CSV" className="text-sm" />
            <button className="justify-self-start rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-white">Load</button>
          </form>
          <ul className="mt-2 grid gap-0.5 text-[11px] text-muted">{Object.values(IMPORTS).map((v) => <li key={v.label}><b>{v.label.split(" (")[0]}:</b> {v.cols.join(", ")}</li>)}</ul>
        </Card>
        <Card title="Estimating package → quote">
          <form action={estimateImportAction} encType="multipart/form-data" className="grid gap-2" data-estimate-form>
            <select name="client" aria-label="Client" className={field}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <input name="title" placeholder="What it's for, e.g. Unit 2 TA access" aria-label="Title" className={field} />
            <input type="file" name="file" accept=".csv,text/csv" required aria-label="Estimate CSV" className="text-sm" />
            <button className="justify-self-start rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-white">Create draft quote</button>
          </form>
          <p className="mt-2 text-xs text-muted">From Ash&apos;s scaffolding, insulation and fire/waterproofing packages, saved as CSV: Section, Description, Qty, Unit, Rate.</p>
        </Card>
      </div>
      <Card title="Runs">
        <Table minWidth={640} head={["When", "File", "Direction", "Rows", "OK", "Failed"]} empty={runs.length ? undefined : "No runs yet."}>
          {runs.map((r, i) => <tr key={i} data-run={r.entity}><Td className="text-xs">{new Date(r.started_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</Td><Td>{r.entity}</Td><Td>{r.direction === "push" ? "→ Oracle" : "← Oracle"}</Td><Td>{r.records}</Td><Td>{r.ok}</Td><Td>{r.failed ? <Pill tone="red">{r.failed}</Pill> : 0}</Td></tr>)}
        </Table>
        {last?.failed ? <ul className="mt-2 grid gap-0.5 text-xs" data-run-failures>{last.log.filter((l) => l.status === "failed").map((l, i) => <li key={i}><b>{l.ref}</b>: {l.message}</li>)}</ul> : null}
      </Card>
    </div>
  );
}
