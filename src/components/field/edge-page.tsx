import Link from "next/link";
import { Card, Flash, Kpi, Mono, PageHeader, Pill, Table, Td } from "@/components/ui";
import type { Session } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { ledger, nodes, presence } from "@/lib/edge";
import { musterAction, verifyLedgerAction } from "@/lib/actions/edge";

const KIND: Record<string, string> = { tag_read: "Tag read", inspection: "Inspection", zone_entry: "Zone entry", zone_exit: "Zone exit", muster_start: "Muster started", muster_checkin: "Muster check-in", muster_clear: "Muster cleared", node_boot: "Node started" };
const READER: Record<string, string> = { uhf_rfid: "UHF RFID", nfc: "NFC", ble: "BLE", laser_barcode: "Laser barcode", manual: "Manual", system: "Edge" };
const ago = (t: string | null) => {
  if (!t) return "never";
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const time = (t: string) => new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Riyadh" });

export async function EdgePage({ s, node, msg }: { s: Session; node?: string; msg?: string }) {
  const base = s.isStaff ? "/ops/edge" : "/client/edge";
  const data = await withUser(s, async (db) => {
    const list = await nodes(db);
    const sel = list.find((n) => n.id === node) ?? list[0];
    const pres = await Promise.all(list.map(async (n) => [n.id, await presence(db, n.site_id)] as const));
    const led = sel ? await ledger(db, { siteId: sel.site_id, limit: 40 }) : [];
    return { list, sel, pres: Object.fromEntries(pres), led };
  });
  const { list, sel, pres, led } = data;
  const inZone = Object.values(pres).reduce((a, p) => a + p.on_site.length, 0);
  const musters = Object.values(pres).filter((p) => p.active).length;
  const sum = (k: "events_24h" | "reads_24h" | "inspections_24h") => list.reduce((a, n) => a + n[k], 0);
  const canMuster = s.isStaff && ["admin", "ops_manager", "hse_training", "site_supervisor"].includes(s.role);

  return (
    <div className="grid gap-5" dir="ltr" lang="en">
      <PageHeader title="Restricted sites · field ledger" sub="Camera-free tag reads (UHF RFID, NFC, BLE, laser barcode), signed on site by the edge node and chained so no record can be changed afterwards." />
      <Flash msg={msg} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Edge nodes" value={list.length} hint={`${list.filter((n) => n.last_sync_at && Date.now() - new Date(n.last_sync_at).getTime() < 36e5).length} synced in the last hour`} />
        <Kpi label="Signed records · 24 h" value={sum("events_24h")} />
        <Kpi label="Tag reads · 24 h" value={sum("reads_24h")} hint="no camera used" />
        <Kpi label="Inspections · 24 h" value={sum("inspections_24h")} tone="brand" />
        <Kpi label="People in zones now" value={inZone} hint={musters ? `${musters} muster active` : "from BLE gate readers"} tone={musters ? "red" : "default"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {list.map((n) => {
          const p = pres[n.id];
          return (
            <Card key={n.id} title={`${n.site_code} · ${n.name}`} className={sel?.id === n.id ? "ring-2 ring-brand" : ""}
              action={<Link href={`${base}?node=${n.id}`} className="text-xs font-semibold text-brand-600">Ledger →</Link>}>
              <div data-node={n.site_code} className="grid gap-2 text-sm">
                <p className="text-muted">{n.site_name}</p>
                <div className="flex flex-wrap gap-1.5">
                  <Pill tone={n.zone === "restricted" ? "red" : "yellow"}>{n.zone}</Pill>
                  {!n.camera_allowed && <Pill tone="dark">camera off</Pill>}
                  <Pill tone={n.mode === "physical" ? "green" : "neutral"}>{n.mode === "physical" ? "on-site hardware" : "virtual node"}</Pill>
                  {n.rejected > 0 && <Pill tone="yellow">{n.rejected} rejected</Pill>}
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted">Hardware</dt><dd>{n.hardware ?? "—"}</dd>
                  <dt className="text-muted">Last sync</dt><dd>{ago(n.last_sync_at)}</dd>
                  <dt className="text-muted">Head</dt><dd><Mono>#{n.last_seq} {n.last_hash.slice(0, 10)}</Mono></dd>
                  <dt className="text-muted">In zone now</dt><dd data-in-zone>{p.on_site.length}</dd>
                </dl>
                <form action={verifyLedgerAction}><input type="hidden" name="node" value={n.id} /><button className="w-full rounded-lg border border-line py-1.5 text-xs font-semibold hover:bg-canvas">Verify every record</button></form>
                {p.active ? (
                  <div className="rounded-lg bg-tag-red-bg p-2 text-xs text-tag-red" data-muster>
                    <p className="font-bold">MUSTER since <span dir="ltr">{time(p.started_at!)}</span> · {p.checked_in.length}/{p.on_site.length} accounted for</p>
                    {p.unaccounted.length > 0 ? (
                      <ul className="mt-1 grid gap-1">{p.unaccounted.map((u) => (
                        <li key={u.badge_id} className="flex items-center justify-between gap-2" data-unaccounted>
                          <span><b>{u.worker ?? u.badge_id}</b> · {u.zone ?? "zone"} · last seen {ago(u.since)}</span>
                          {canMuster && <form action={musterAction}><input type="hidden" name="node" value={n.id} /><input type="hidden" name="step" value="checkin" /><input type="hidden" name="badge" value={u.badge_id} /><button className="rounded bg-white px-1.5 py-0.5 font-semibold">Found</button></form>}
                        </li>))}</ul>
                    ) : <p className="mt-1 font-semibold text-tag-green">Everyone accounted for.</p>}
                    {canMuster && (
                      <div className="mt-2 flex gap-1.5">
                        <form action={musterAction}><input type="hidden" name="node" value={n.id} /><input type="hidden" name="step" value="reads" /><button className="rounded bg-ink px-2 py-1 font-semibold text-white">Muster point reads</button></form>
                        <form action={musterAction}><input type="hidden" name="node" value={n.id} /><input type="hidden" name="step" value="clear" /><button className="rounded border border-tag-red px-2 py-1 font-semibold">Clear muster</button></form>
                      </div>
                    )}
                  </div>
                ) : canMuster && (
                  <form action={musterAction} className="flex gap-1.5"><input type="hidden" name="node" value={n.id} /><input type="hidden" name="step" value="start" />
                    <select name="reason" aria-label="Muster reason" className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 text-xs"><option>Drill</option><option>Gas alarm</option><option>Fire alarm</option><option>Weather</option></select>
                    <button className="rounded-lg bg-tag-red px-2 py-1.5 text-xs font-semibold text-white">Start muster</button></form>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {sel && (
        <Card title={`Ledger · ${sel.site_code} · ${sel.name}`} id="ledger">
          <Table minWidth={980} head={["#", "Time (KSA)", "Record", "Reader", "Device", "Tag / badge", "Result", "Hash ← previous"]} empty={led.length ? undefined : "No records yet."}>
            {led.map((e) => (
              <tr key={e.id} data-ledger-row={e.kind}>
                <Td><Mono>{e.seq}</Mono></Td>
                <Td className="whitespace-nowrap text-xs"><span dir="ltr">{time(e.recorded_at)}</span></Td>
                <Td>{KIND[e.kind] ?? e.kind}{e.kind === "inspection" && <> · <b className="uppercase">{String(e.payload.result)}</b> by {String(e.payload.inspector_name ?? "")}</>}{e.kind === "muster_start" && <> · {String(e.payload.reason ?? "")}</>}{e.kind.startsWith("zone") && e.payload.zone ? <> · {String(e.payload.zone)}</> : null}</Td>
                <Td className="text-xs">{READER[e.reader] ?? e.reader}</Td>
                <Td><Mono>{e.device_id ?? "—"}</Mono></Td>
                <Td className="text-xs">{e.tag_no ? <Mono>{e.tag_no}</Mono> : e.worker ?? <Mono>{e.badge_id ?? e.tag_ref ?? "—"}</Mono>}</Td>
                <Td>{e.outcome && e.outcome !== "ok" ? <Pill tone="yellow">{e.outcome}</Pill> : <Pill tone="green">signed</Pill>}</Td>
                <Td className="whitespace-nowrap"><Mono>{e.hash.slice(0, 8)} ← {e.prev_hash.slice(0, 8)}</Mono></Td>
              </tr>
            ))}
          </Table>
          <p className="mt-3 text-xs text-muted">Each record&apos;s hash covers its content and the previous record&apos;s hash, and is signed with the edge node&apos;s ed25519 key. Changing, deleting or reordering any record breaks every hash after it. {s.isStaff ? "" : "You can re-verify the whole chain yourself at any time."}</p>
        </Card>
      )}
    </div>
  );
}
