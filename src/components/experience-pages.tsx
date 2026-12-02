import Link from "next/link";
import { Card, Flash, Kpi, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { rows, withUser } from "@/lib/db";
import { askContract, clauses, controlRoom, ownerProjects, partnerScope } from "@/lib/experience";
import { partnerReportAction } from "@/lib/actions/experience";
import type { Loc } from "@/lib/format";

const tx = (l: Loc, en: string, ar: string) => (l === "ar" ? ar : en);

/** Project tab: the contract as searchable clauses, and questions answered from the clauses only. */
export async function ContractTab({ s, projectId, back, q, ask, l }: { s: Session; projectId: string; back: string; q?: string; ask?: string; l: Loc }) {
  const [list, answer] = await Promise.all([clauses(s, projectId, q), ask ? askContract(s, projectId, ask).catch((e) => ({ answer: (e as Error).message, clauses: [], mode: "mock" as const })) : null]);
  const path = back.split("?")[0];
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_1.2fr]" data-contract>
      <Card title={tx(l, "Ask the contract", "اسأل العقد")}>
        <form action={path} className="grid gap-2"><input type="hidden" name="tab" value="contract" />
          <input name="ask" defaultValue={ask} placeholder={tx(l, "e.g. Who pays for stand-by when the permit is late?", "مثال: من يتحمل التوقف عند تأخر التصريح؟")} aria-label="Question" className="rounded-lg border border-line bg-panel px-3 py-2 text-sm" />
          <button className="justify-self-start rounded-lg bg-ink px-3 py-1.5 text-sm font-semibold text-white">{tx(l, "Ask", "اسأل")}</button></form>
        {answer && <div className="mt-3 rounded-lg bg-brand-50 p-3 text-sm" data-answer><p>{answer.answer}</p>{answer.mode === "mock" && <p className="mt-1 text-xs text-muted">Answer quoted from the best-matching clause (AI demo mode).</p>}</div>}
        <p className="mt-3 text-xs text-muted">{tx(l, "Answers come only from the signed contract's clauses and always cite them. Both sides see the same text.", "الإجابات من بنود العقد الموقع فقط.")}</p>
      </Card>
      <Card title={`${tx(l, "Clauses", "البنود")} · ${list.length}`}>
        <form action={path} className="mb-3 flex gap-2"><input type="hidden" name="tab" value="contract" /><input name="q" defaultValue={q} placeholder={tx(l, "Search clauses", "ابحث في البنود")} aria-label="Search clauses" className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-1.5 text-sm" /><button className="rounded-lg border border-line px-3 text-sm">{tx(l, "Search", "بحث")}</button></form>
        <ol className="grid gap-3 text-sm" dir="ltr">{list.map((c) => <li key={c.clause_no} data-clause={c.clause_no} className={answer?.clauses.some((a) => a.clause_no === c.clause_no) ? "rounded-lg bg-brand-50 p-2" : ""}><b>{c.clause_no} {c.title}</b><p className="mt-0.5 text-muted">{c.body}</p></li>)}</ol>
        {!list.length && <p className="text-sm text-muted">{tx(l, "No clauses match.", "لا توجد بنود مطابقة.")}</p>}
      </Card>
    </div>
  );
}

export async function OwnerPage({ s }: { s: Session }) {
  const list = await ownerProjects(s);
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="As asset owner" sub="Projects on your assets where RGS works for a contractor (EPC). You see progress, safety and quality as they happen; commercial terms stay between RGS and the contractor." />
      {list.map((p) => (
        <Card key={p.id} title={`${p.ref} · ${p.name.split(" · ")[0]}`} action={<span className="text-xs text-muted">Contractor: {p.epc} · {p.site}</span>}>
          <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]" data-owner-project={p.ref}>
            <div className="grid gap-1.5">{p.areas.map((a) => (
              <div key={a.code} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-2 text-sm"><Mono>{a.code}</Mono><div className="h-2 rounded bg-canvas"><div className="h-2 rounded bg-brand" style={{ width: `${Math.min(100, Number(a.stage_pct))}%` }} /></div><span className="text-end tabular-nums">{Math.round(Number(a.stage_pct))}%</span></div>
            ))}</div>
            <div className="grid grid-cols-2 gap-2">
              <Kpi label="Tags green" value={p.tags.find((t) => t.status === "green")?.n ?? 0} />
              <Kpi label="Red tags" value={p.tags.find((t) => t.status === "red")?.n ?? 0} tone={(p.tags.find((t) => t.status === "red")?.n ?? 0) ? "red" : "default"} />
              <Kpi label="Incidents (30 d)" value={p.incidents} />
              <Kpi label="Open findings" value={p.findings} />
            </div>
          </div>
          <p className="mt-3 text-xs text-muted">Site diaries this week: {p.diaries.map((d) => `${d.day.slice(5)} ${d.status} (${d.people} people)`).join(" · ") || "none submitted"}</p>
          <p className="mt-1 text-xs text-muted" data-no-money>No claims, invoices or rates are shown in the owner view.</p>
        </Card>
      ))}
      {!list.length && <Card><p className="text-sm text-muted">No projects on your assets are run through a contractor.</p></Card>}
    </div>
  );
}

export async function PartnerPage({ s, msg }: { s: Session; msg?: string }) {
  const list = await partnerScope(s);
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title={`Partner portal · ${s.companyName ?? ""}`} sub="The equipment RGS has shared with your company. Upload your thorough-examination reports here; RGS and the client see the result straight away." />
      <Flash msg={msg} />
      <Card>
        <Table minWidth={760} head={["Equipment", "Site · location", "Status", "Next thorough exam", "Last check", "Upload report"]} empty={list.length ? undefined : "Nothing shared with your company yet."}>
          {list.map((e) => (
            <tr key={e.id} data-partner-item={e.tag_no}>
              <Td><Mono>{e.tag_no}</Mono><div className="text-xs text-muted">{e.model}</div></Td><Td><Mono>{e.site}</Mono> <span className="text-xs">{e.location_desc}</span></Td>
              <Td><Pill tone={e.status === "in_service" ? "green" : e.status === "out_of_service" ? "red" : "yellow"}>{e.status.replace(/_/g, " ")}</Pill></Td><Td className="text-xs">{e.thorough_exam_due ?? "—"}</Td><Td className="text-xs">{e.last_check ?? "—"}</Td>
              <Td>{e.can_upload && s.role !== "client_viewer" ? (
                <form action={partnerReportAction} encType="multipart/form-data" className="grid gap-1"><input type="hidden" name="equipment" value={e.id} />
                  <input type="file" name="file" accept="application/pdf" required aria-label="Report PDF" className="text-xs" />
                  <div className="flex gap-1"><select name="result" aria-label="Result" className="rounded border border-line bg-panel px-1 text-xs"><option value="pass">Pass</option><option value="fail">Fail</option></select>
                    <input name="notes" required placeholder="Summary" aria-label="Summary" className="min-w-0 flex-1 rounded border border-line bg-panel px-1 text-xs" /><button className="rounded bg-ink px-2 text-xs font-semibold text-white">Upload</button></div></form>
              ) : <span className="text-xs text-muted">view only</span>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

export async function ControlRoomPage({ s, site }: { s: Session; site?: string }) {
  const sites = await withUser(s, (db) => rows<{ code: string; name: string }>(db, "select code, name from sites where status = 'active' order by code"));
  const code = site ?? sites[0]?.code;
  const d = code ? await controlRoom(s, code) : null;
  const T = ({ label, value, tone }: { label: string; value: number | string; tone?: "red" | "yellow" | "green" }) => (
    <div className={`rounded-2xl p-5 ${tone === "red" ? "bg-[#5b1010]" : tone === "yellow" ? "bg-[#4d3b05]" : tone === "green" ? "bg-[#0d3b1f]" : "bg-white/5"}`}><p className="text-sm text-white/60">{label}</p><p className="mt-1 text-5xl font-semibold tabular-nums">{value}</p></div>
  );
  return (
    <div className="min-h-dvh bg-[#0b0f16] p-6 text-white" dir="ltr" lang="en" data-control-room>
      <meta httpEquiv="refresh" content="60" />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-sm text-white/50">RGS OneSite · control room · refreshes every minute</p><h1 className="text-3xl font-semibold">{d ? `${d.site.code} · ${d.site.name}` : "No site"}</h1></div>
        <nav className="flex flex-wrap gap-1.5">{sites.map((x) => <Link key={x.code} href={`/screen?site=${x.code}`} className={`rounded-full px-3 py-1 font-mono text-xs ${x.code === code ? "bg-white text-black" : "bg-white/10"}`}>{x.code}</Link>)}<Link href={s.isStaff ? "/ops" : "/client"} className="ms-3 text-xs text-white/50">Exit</Link></nav>
      </header>
      {d && (
        <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-6">
          <T label="People on site today" value={d.people} /><T label="Hours today" value={d.hours} />
          <T label="Scaffolds green" value={d.green} tone="green" /><T label="Yellow · restricted" value={d.yellow} tone={d.yellow ? "yellow" : undefined} />
          <T label="Red · do not use" value={d.red} tone={d.red ? "red" : undefined} /><T label="Inspections due today" value={d.due} tone={d.due ? "yellow" : undefined} />
          <T label="Equipment out of service" value={d.equipmentDown} tone={d.equipmentDown ? "red" : undefined} /><T label="Deliveries today" value={d.deliveries} />
          <T label="Incidents today" value={d.incidents} tone={d.incidents ? "red" : "green"} /><T label="Tag reads today" value={d.reads} />
          <div className="col-span-2 rounded-2xl bg-white/5 p-5"><p className="text-sm text-white/60">Today&apos;s site diaries</p><ul className="mt-2 grid gap-1">{d.diaries.map((x) => <li key={x.ref} className="flex justify-between font-mono"><span>{x.ref}</span><span className={x.status === "approved" ? "text-green-400" : x.status === "disputed" ? "text-red-400" : "text-white/60"}>{x.status ?? "not started"}</span></li>)}</ul></div>
        </div>
      )}
    </div>
  );
}
