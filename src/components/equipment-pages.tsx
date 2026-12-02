import Link from "next/link";
import { Card, Flash, Kpi, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { CHECK_KINDS, CHECKLISTS, dueState, equipmentItem, equipmentList, KINDS, rentalMeter, type Kind } from "@/lib/equipment";
import { checkAction, offHireAction } from "@/lib/actions/equipment";
import { sar } from "@/components/command/format";

const field = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";
const STATUS: Record<string, "green" | "red" | "yellow" | "neutral"> = { in_service: "green", out_of_service: "red", installing: "yellow", dismantled: "neutral" };
const READER: Record<string, string> = { uhf_rfid: "UHF RFID", nfc: "NFC", laser_barcode: "Laser barcode", manual: "Typed" };

export async function EquipmentPage({ s, kind, msg }: { s: Session; kind?: string; msg?: string }) {
  const base = s.isStaff ? "/ops" : "/client";
  const list = await equipmentList(s, kind && kind in KINDS ? kind : undefined);
  const all = kind ? await equipmentList(s) : list;
  const states = all.map((e) => ({ e, d: dueState(e) }));
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Access equipment and temporary works" sub="Mast climbers, hoists, cradles, V-Deck suspended platforms and slab shoring: where each one is, its daily check, its 6-monthly thorough examination and who may operate it." />
      <Flash msg={msg} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="In service" value={all.filter((e) => e.status === "in_service").length} />
        <Kpi label="Out of service" value={all.filter((e) => e.status === "out_of_service").length} tone={all.some((e) => e.status === "out_of_service") ? "red" : "default"} />
        <Kpi label="Exams overdue or due in 14 days" value={states.filter((x) => x.d.examOverdue || x.d.examSoon).length} tone={states.some((x) => x.d.examOverdue) ? "red" : "yellow"} />
        <Kpi label="Daily check not done today" value={states.filter((x) => x.d.dailyMissing).length} tone={states.some((x) => x.d.dailyMissing) ? "yellow" : "default"} />
      </div>
      <div className="flex flex-wrap gap-2 text-sm" role="toolbar" aria-label="Type">
        <Link href={`${base}/equipment`} className={`rounded-full px-3 py-1 text-xs font-semibold ${!kind ? "bg-ink text-white" : "border border-line bg-panel"}`}>All</Link>
        {Object.entries(KINDS).map(([k, v]) => <Link key={k} href={`${base}/equipment?kind=${k}`} className={`rounded-full px-3 py-1 text-xs font-semibold ${kind === k ? "bg-ink text-white" : "border border-line bg-panel"}`}>{v[0]} · {all.filter((e) => e.kind === k).length}</Link>)}
      </div>
      <Card>
        <Table minWidth={920} head={["Tag", "Type", "Site · location", "Load / height", "Status", "Daily check", "Thorough exam", "Operator"]} empty={list.length ? undefined : "Nothing registered."}>
          {list.map((e) => { const d = dueState(e); return (
            <tr key={e.id} data-equipment={e.tag_no}>
              <Td><Link href={`${base}/equipment/${e.tag_no}`} className="font-semibold text-brand-600"><Mono>{e.tag_no}</Mono></Link><div className="text-xs text-muted">{e.model}</div></Td>
              <Td className="text-xs">{KINDS[e.kind][0]}</Td>
              <Td><Mono>{e.site_code}</Mono> <span className="text-xs">{e.location_desc}</span></Td>
              <Td className="text-xs tabular-nums">{e.rated_load_kg ? `${e.rated_load_kg.toLocaleString("en-US")} kg` : "—"} · {e.height_m ? `${Number(e.height_m)} m` : "—"}</Td>
              <Td><Pill tone={STATUS[e.status]}>{e.status.replace(/_/g, " ")}</Pill></Td>
              <Td className="text-xs">{d.dailyMissing ? <Pill tone="yellow">not today</Pill> : e.last_daily_check ?? "—"}</Td>
              <Td className="text-xs">{e.thorough_exam_due ? (d.examOverdue ? <Pill tone="red">overdue {-d.examDays!} d</Pill> : d.examSoon ? <Pill tone="yellow">in {d.examDays} d</Pill> : e.thorough_exam_due) : "—"}</Td>
              <Td className="text-xs">{e.operator_cert ?? "—"}</Td>
            </tr>); })}
        </Table>
      </Card>
    </div>
  );
}

export async function EquipmentItemPage({ s, tag, msg }: { s: Session; tag: string; msg?: string }) {
  const base = s.isStaff ? "/ops" : "/client";
  const data = await equipmentItem(s, tag);
  if (!data) return <p>Not found.</p>;
  const { e, checks } = data;
  const d = dueState(e);
  const canCheck = s.isStaff && ["admin", "ops_manager", "inspector", "site_supervisor", "hse_training"].includes(s.role);
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title={`${e.tag_no} · ${KINDS[e.kind][0].replace(/s$/, "")}`} sub={`${e.site_code} ${e.site_name} · ${e.location_desc ?? ""}`} actions={<Link href={`${base}/equipment`} className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm">← Equipment</Link>} />
      <Flash msg={msg} />
      {e.notes && <p role="note" className={`rounded-lg p-3 text-sm ${e.status === "out_of_service" ? "bg-tag-red-bg text-tag-red" : "bg-tag-yellow-bg text-tag-yellow"}`}>{e.notes}</p>}
      <div className="grid gap-4 xl:grid-cols-[1fr_1.3fr]">
        <Card title="Record">
          <dl className="grid grid-cols-[10rem_1fr] gap-y-1.5 text-sm" data-equipment-status={e.status}>
            <dt className="text-muted">Status</dt><dd><Pill tone={STATUS[e.status]}>{e.status.replace(/_/g, " ")}</Pill></dd>
            <dt className="text-muted">Model · serial</dt><dd>{e.model} · <Mono>{e.serial}</Mono></dd>
            <dt className="text-muted">Rated load · height</dt><dd>{e.rated_load_kg ? `${e.rated_load_kg.toLocaleString("en-US")} kg` : "—"} · {e.height_m ? `${Number(e.height_m)} m` : "—"}</dd>
            <dt className="text-muted">Installed</dt><dd>{e.installed_at ?? "—"}</dd>
            <dt className="text-muted">Last daily check</dt><dd>{e.last_daily_check ?? "—"} {d.dailyMissing && <Pill tone="yellow">not done today</Pill>}</dd>
            <dt className="text-muted">Thorough examination due</dt><dd>{e.thorough_exam_due ?? "—"} {d.examOverdue && <Pill tone="red">overdue</Pill>}</dd>
            <dt className="text-muted">Load test</dt><dd>{e.load_test_at ?? "—"}</dd>
            <dt className="text-muted">Operator must hold</dt><dd>{e.operator_cert ?? "—"}</dd>
            <dt className="text-muted">RFID · NFC</dt><dd className="font-mono text-xs">{e.rfid_epc} · {e.nfc_uid}</dd>
          </dl>
        </Card>
        {canCheck && (
          <Card title="Record a check">
            <form action={checkAction} className="grid gap-2" data-check-form>
              <input type="hidden" name="tag" value={e.tag_no} /><input type="hidden" name="eq_kind" value={e.kind} />
              <div className="grid gap-2 md:grid-cols-2">
                <select name="kind" aria-label="Check" className={field} defaultValue="daily">{Object.entries(CHECK_KINDS).filter(([k]) => e.kind === "shoring" || !["pour_signoff", "striking"].includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <select name="reader" aria-label="Identified by" className={field}>{Object.entries(READER).map(([k, v]) => <option key={k} value={k}>Identified by {v}</option>)}</select>
              </div>
              <ul className="grid gap-1 text-sm">{CHECKLISTS[e.kind].map(([code, label]) => (
                <li key={code} className="flex items-center justify-between gap-2 rounded border border-line px-2 py-1"><span>{label}</span>
                  <select name={`item_${code}`} aria-label={label} className="rounded border border-line bg-panel px-1 text-xs"><option value="pass">Pass</option><option value="fail">Fail</option></select></li>
              ))}</ul>
              <textarea name="notes" rows={2} placeholder="Notes (required if anything fails)" aria-label="Notes" className={field} />
              <button className="justify-self-start rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">Record check</button>
            </form>
          </Card>
        )}
      </div>
      <Card title={`Checks · ${checks.length}`}>
        <Table minWidth={680} head={["When", "Check", "Result", "By", "Identified by", "Notes"]}>
          {checks.map((c, i) => (
            <tr key={i} data-check={c.result}><Td className="whitespace-nowrap text-xs">{new Date(c.checked_at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</Td>
              <Td className="text-xs">{CHECK_KINDS[c.kind]}</Td><Td><Pill tone={c.result === "pass" ? "green" : "red"}>{c.result}</Pill></Td><Td className="text-xs">{c.by}</Td><Td className="text-xs">{READER[c.reader ?? "manual"] ?? c.reader}</Td>
              <Td className="text-xs">{c.notes}{c.checklist?.filter((x) => x.result === "fail").map((x) => ` · ${x.code} failed`).join("")}</Td></tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

export async function RentalPage({ s, msg }: { s: Session; msg?: string }) {
  const list = await rentalMeter(s);
  const total = list.reduce((a, x) => a + Number(x.cost), 0), perDay = list.reduce((a, x) => a + Number(x.qty) * Number(x.rate_day), 0);
  const canAct = !s.isStaff && s.role !== "client_viewer";
  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Rental meter" sub="Every component on hire on your sites, how long it has been on hire, and the rental running today. Request off-hire when you no longer need it; the meter stops on the collection date." />
      <Flash msg={msg} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Lines on hire" value={list.filter((x) => x.status === "on_hire").length} />
        <Kpi label="Running per day" value={sar(perDay)} tone="brand" />
        <Kpi label="Accrued since start" value={sar(total)} />
        <Kpi label="Off-hire requested" value={list.filter((x) => x.status === "off_hire_requested").length} />
      </div>
      <Card>
        <Table minWidth={900} head={["Site", "Item", "Qty", "Rate / day", "On hire since", "Days", "Running cost", "Billed until", ""]} empty={list.length ? undefined : "Nothing on hire."}>
          {list.map((x) => (
            <tr key={x.id} data-hire={x.status}>
              <Td><Mono>{x.site_code}</Mono></Td><Td>{x.item} <span className="text-xs text-muted">· {x.sku}</span></Td><Td className="tabular-nums">{Number(x.qty).toLocaleString("en-US")}</Td>
              <Td className="tabular-nums">SAR {Number(x.rate_day).toFixed(2)}</Td><Td className="text-xs">{x.start_date}</Td><Td className="tabular-nums" data-days>{x.days}</Td>
              <Td className="font-semibold tabular-nums">{sar(Number(x.cost))}</Td><Td className="text-xs">{x.billed_until ?? "—"}</Td>
              <Td>{x.status === "off_hire_requested" ? <Pill tone="yellow">off-hire requested</Pill> : canAct ? <form action={offHireAction}><input type="hidden" name="id" value={x.id} /><button className="rounded border border-line px-2 py-1 text-xs font-semibold">Request off-hire</button></form> : null}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
