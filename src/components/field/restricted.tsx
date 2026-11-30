"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CHECKLIST, rank, suggestTag, type ItemResult, type TagStatus } from "@/lib/checklist";

type Site = { id: string; code: string; name: string; zone: string; camera_allowed: boolean; access_requirements: string | null; node_id: string | null; node_name: string | null; tags: { tag_no: string; rfid_epc: string | null; nfc_uid: string | null; location_desc: string | null }[] };
type Scaffold = { tag_no: string; status: string; type: string; location_desc: string | null; restrictions: string | null; load_class: string | null; next_inspection_due: string | null; rfid_epc: string | null; nfc_uid: string | null; open_defects: number };
type Reader = "uhf_rfid" | "nfc" | "laser_barcode" | "manual";
type Receipt = { seq: number; hash: string; what: string; at: string };

const READERS: { key: Reader; label: string; hint: string }[] = [
  { key: "uhf_rfid", label: "UHF RFID", hint: "Pull the trigger on the ATEX handheld. It reads the scaffold's RFID inlay from up to 3 m, even painted over or behind lagging." },
  { key: "nfc", label: "NFC tap", hint: "Hold the phone or badge reader against the NFC tag on the scaffold tag holder." },
  { key: "laser_barcode", label: "Laser barcode", hint: "Laser scanner (no camera) reads the printed barcode on the tag." },
  { key: "manual", label: "Type tag no.", hint: "Last resort: type the tag number printed on the tag. The ledger records that it was typed." },
];
const STYLE: Record<string, string> = { green: "bg-tag-green text-white", yellow: "bg-[#e0a300] text-ink", red: "bg-tag-red text-white", erecting: "bg-white/20 text-white", dismantled: "bg-white/20 text-white" };

export function RestrictedField({ sites, inspector, canFull }: { sites: Site[]; inspector: string; canFull: boolean }) {
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const site = sites.find((s) => s.id === siteId);
  const [reader, setReader] = useState<Reader>("uhf_rfid");
  const [device, setDevice] = useState("HH-ATEX-0000");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sc, setSc] = useState<(Scaffold & { ref: string; reader: Reader }) | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [nfcState, setNfcState] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try { const d = localStorage.getItem("rgs.device") ?? `HH-ATEX-${Math.floor(1000 + Math.random() * 9000)}`; localStorage.setItem("rgs.device", d); setDevice(d); } catch {}
  }, []);
  // Keyboard-wedge readers type into whatever has focus: keep the read box focused while no scaffold is open.
  useEffect(() => { if (!sc && reader !== "nfc") input.current?.focus(); }, [sc, reader, siteId]);

  async function read(ref: string, how: Reader) {
    if (!site?.node_id || !ref.trim()) return;
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/edge/event", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "tag_read", node: site.node_id, reader: how, device_id: device, value: ref }) });
      const d = await r.json();
      if (d.seq) setReceipts((x) => [{ seq: d.seq, hash: d.hash ?? "", what: `${READERS.find((k) => k.key === how)?.label} read ${ref}`, at: new Date().toLocaleTimeString() }, ...x].slice(0, 8));
      if (!r.ok) throw new Error(d.error);
      setSc({ ...d.scaffold, ref, reader: how });
      setValue("");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  async function tapNfc() {
    setErr(null);
    if (!("NDEFReader" in window)) { setNfcState("This device has no Web NFC (Android Chrome supports it). Use the simulator below or the UHF reader."); return; }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const nd = new (window as any).NDEFReader();
      await nd.scan();
      setNfcState("Hold the phone to the tag…");
      nd.onreading = (ev: { serialNumber: string }) => { setNfcState(null); read(ev.serialNumber, "nfc"); };
    } catch (e) { setNfcState(`NFC unavailable: ${(e as Error).message}`); }
  }

  return (
    <div className="pb-24">
      <header className="sticky top-0 z-10 bg-ink px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))] text-white">
        <a href="/field" className="text-xs text-white/60">← Field</a>
        <div className="mt-2 flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">Restricted-area inspection</h1>
          <span className="rounded-full bg-tag-red px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide" data-camera-off>Camera off</span>
        </div>
        <label className="mt-3 block text-xs text-white/60" htmlFor="site">Site and edge node</label>
        <select id="site" value={siteId} onChange={(e) => { setSiteId(e.target.value); setSc(null); }} className="mt-1 w-full rounded-lg bg-white/10 px-3 py-2 text-sm">
          {sites.map((s) => <option key={s.id} value={s.id} className="text-ink">{s.code} · {s.name}</option>)}
        </select>
        {site && <p className="mt-2 text-[11px] leading-snug text-white/60">{site.zone === "restricted" ? "Restricted area" : "Hazardous area"}: no cameras, no photos. Every read and inspection is signed by <b className="text-white/90">{site.node_name}</b> and chained, so it can&apos;t be edited later. Device <span className="font-mono">{device}</span>.</p>}
      </header>

      {!sc && (
        <section className="grid gap-3 p-4">
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-panel p-1 text-center text-xs font-semibold" role="tablist" aria-label="Reader">
            {READERS.map((r) => <button key={r.key} role="tab" aria-selected={reader === r.key} onClick={() => setReader(r.key)} className={`rounded-lg px-1 py-2 ${reader === r.key ? "bg-ink text-white" : ""}`}>{r.label}</button>)}
          </div>
          <p className="text-sm text-muted">{READERS.find((r) => r.key === reader)?.hint}</p>
          {reader === "nfc" ? (
            <button onClick={tapNfc} className="rounded-xl bg-brand py-4 font-semibold text-white">Tap NFC tag</button>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); read(value, reader); }} className="flex gap-2">
              <input ref={input} value={value} onChange={(e) => setValue(e.target.value)} name="tagRead" autoComplete="off" autoCapitalize="characters" spellCheck={false} inputMode={reader === "manual" ? "text" : "none"}
                placeholder={reader === "manual" ? "e.g. KRN-0003" : "Waiting for reader…"} aria-label="Tag read" className="min-w-0 flex-1 rounded-xl border border-line bg-panel px-3 py-3 font-mono text-sm" />
              <button disabled={busy || !value.trim()} className="rounded-xl bg-ink px-4 font-semibold text-white disabled:opacity-40">Read</button>
            </form>
          )}
          {nfcState && <p className="rounded-lg bg-panel p-2 text-xs">{nfcState}</p>}
          {err && <p role="alert" className="rounded-lg bg-tag-red-bg p-3 text-sm text-tag-red">{err}</p>}

          <details className="rounded-xl border border-dashed border-line p-3" open>
            <summary className="cursor-pointer text-sm font-semibold">Tags in range (demo: no reader attached)</summary>
            <p className="mt-1 text-xs text-muted">On site these arrive from the reader. Here, tap one to send the same read the hardware would.</p>
            <ul className="mt-2 grid gap-1.5">
              {site?.tags.map((t) => (
                <li key={t.tag_no} className="flex items-center gap-2 text-xs">
                  <span className="w-20 font-mono font-semibold">{t.tag_no}</span>
                  <span className="min-w-0 flex-1 truncate text-muted">{t.location_desc}</span>
                  {t.rfid_epc && <button data-sim="uhf" onClick={() => read(t.rfid_epc!, "uhf_rfid")} className="rounded bg-ink px-2 py-1 font-mono text-[10px] text-white" title={t.rfid_epc}>UHF</button>}
                  {t.nfc_uid && <button data-sim="nfc" onClick={() => read(t.nfc_uid!, "nfc")} className="rounded bg-panel px-2 py-1 font-mono text-[10px]" title={t.nfc_uid}>NFC</button>}
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      {sc && site?.node_id && <Inspect sc={sc} node={site.node_id} device={device} inspector={inspector} canFull={canFull}
        onDone={(r) => { setReceipts((x) => [r, ...x].slice(0, 8)); setSc(null); }} onCancel={() => setSc(null)} />}

      {receipts.length > 0 && (
        <section className="px-4" aria-label="Ledger receipts">
          <h2 className="eyebrow mb-2">Signed on the edge</h2>
          <ul className="grid gap-1 text-xs" data-receipts>
            {receipts.map((r) => <li key={r.seq} className="flex gap-2 rounded-lg bg-panel px-2 py-1.5"><span className="font-mono font-semibold">#{r.seq}</span><span className="min-w-0 flex-1 truncate">{r.what}</span><span className="font-mono text-muted">{r.hash.slice(0, 10)}</span></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

function Inspect({ sc, node, device, inspector, canFull, onDone, onCancel }: { sc: Scaffold & { ref: string; reader: Reader }; node: string; device: string; inspector: string; canFull: boolean; onDone: (r: Receipt) => void; onCancel: () => void }) {
  const [res, setRes] = useState<Record<string, ItemResult>>(() => Object.fromEntries(CHECKLIST.map((c) => [c.code, c.code === "HAR" ? "na" : "pass"])));
  const [type, setType] = useState(sc.status === "erecting" ? "handover" : "periodic_7day");
  const [pick, setPick] = useState<TagStatus | null>(null);
  const [restr, setRestr] = useState("");
  const [why, setWhy] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const checklist = CHECKLIST.map((c) => ({ code: c.code, result: res[c.code] }));
  const sug = useMemo(() => suggestTag(checklist), [res]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen: TagStatus = pick ?? (canFull ? sug.status : "red");
  const needsWhy = rank[chosen] < rank[sug.status];
  const cycle = (v: ItemResult): ItemResult => (v === "pass" ? "fail" : v === "fail" ? "na" : "pass");

  async function submit() {
    setBusy(true); setErr(null);
    try {
      const inspection = { offline_id: crypto.randomUUID(), tag_no: sc.tag_no, type, checklist, result: chosen, restrictions: chosen === "yellow" ? restr || sug.restrictions.join("; ") : undefined,
        override_reason: needsWhy ? why : undefined, photos: [], competent_person_confirmed: ok, inspected_at: new Date().toISOString() };
      const r = await fetch("/api/edge/event", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "inspection", node, reader: sc.reader, device_id: device, value: sc.ref, inspection }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      onDone({ seq: d.seq, hash: d.hash, what: `${sc.tag_no} tagged ${chosen.toUpperCase()} by ${inspector}`, at: new Date().toLocaleTimeString() });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <section className="grid gap-3 p-4" data-inspect={sc.tag_no}>
      <div className="rounded-xl bg-ink p-4 text-white">
        <div className="flex items-center justify-between"><span className="font-mono text-lg font-semibold">{sc.tag_no}</span><span className={`rounded-full px-2 py-0.5 text-xs font-bold uppercase ${STYLE[sc.status] ?? ""}`}>{sc.status}</span></div>
        <p className="text-sm text-white/80">{sc.location_desc}</p>
        <p className="mt-1 font-mono text-[10px] text-white/50">{sc.reader === "uhf_rfid" ? `EPC ${sc.rfid_epc}` : sc.reader === "nfc" ? `NFC ${sc.nfc_uid}` : `Read ${sc.ref}`} · {sc.load_class}</p>
        {(sc.restrictions || sc.open_defects > 0) && <p className="mt-2 rounded bg-white/10 p-2 text-xs">{sc.restrictions}{sc.open_defects > 0 && ` · ${sc.open_defects} open defect(s)`}</p>}
      </div>
      <label className="text-sm">Inspection type{" "}
        <select value={type} onChange={(e) => setType(e.target.value)} className="ms-1 rounded border border-line bg-panel px-2 py-1">
          <option value="periodic_7day">7-day periodic</option><option value="handover">Handover</option><option value="after_weather">After weather</option><option value="after_modification">After modification</option><option value="ad_hoc">Ad hoc</option>
        </select>
      </label>
      <ul className="grid gap-1" aria-label="Checklist">
        {CHECKLIST.map((c) => (
          <li key={c.code}>
            <button type="button" data-item={c.code} onClick={() => { setRes((r) => ({ ...r, [c.code]: cycle(r[c.code]) })); setPick(null); }}
              className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-start text-sm ${res[c.code] === "fail" ? "border-tag-red bg-tag-red-bg" : res[c.code] === "na" ? "border-line opacity-60" : "border-line bg-panel"}`}>
              <span className={`w-10 shrink-0 rounded text-center text-[11px] font-bold ${res[c.code] === "pass" ? "bg-tag-green text-white" : res[c.code] === "fail" ? "bg-tag-red text-white" : "bg-line"}`}>{res[c.code].toUpperCase()}</span>
              <span className="min-w-0 flex-1">{c.en}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="text-sm">Checklist suggests <b className="uppercase" data-suggested>{sug.status}</b>{sug.reasons.length > 0 && `: ${sug.reasons.join("; ")}`}</p>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Tag">
        {(["green", "yellow", "red"] as TagStatus[]).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={chosen === t} disabled={!canFull && t !== "red"} onClick={() => setPick(t)}
            className={`rounded-xl border-2 py-3 text-sm font-bold uppercase disabled:opacity-30 ${chosen === t ? STYLE[t] + " border-transparent" : "border-line"}`}>{t}</button>
        ))}
      </div>
      {chosen === "yellow" && <textarea value={restr} onChange={(e) => setRestr(e.target.value)} placeholder={sug.restrictions.join("; ") || "Restriction written on the tag"} aria-label="Restriction" className="rounded-xl border border-line bg-panel p-2 text-sm" rows={2} />}
      {needsWhy && <textarea value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why a less severe tag than the checklist suggests (min. 10 characters)" aria-label="Override reason" className="rounded-xl border border-tag-red bg-panel p-2 text-sm" rows={2} />}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-1" name="confirm" /> I, {inspector}, inspected this scaffold in person and am competent to tag it.</label>
      {err && <p role="alert" className="rounded-lg bg-tag-red-bg p-3 text-sm text-tag-red">{err}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="rounded-xl border border-line px-4 py-3 text-sm">Cancel</button>
        <button type="button" onClick={submit} disabled={busy || !ok} className="flex-1 rounded-xl bg-brand py-3 font-semibold text-white disabled:opacity-40">{busy ? "Signing…" : `Sign and tag ${chosen.toUpperCase()}`}</button>
      </div>
    </section>
  );
}
