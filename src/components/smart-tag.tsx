import bwipjs from "bwip-js/node";
import QRCode from "qrcode";
import type { Db } from "@/lib/db";
import { rows } from "@/lib/db";

/*
 * RGS smart tag: one physical tag that every allowed reader can identify.
 *  - QR code (phones and imagers where cameras are allowed) → opens the live record
 *  - Code 128 barcode (laser scanners: no camera) → the tag number
 *  - UHF RFID inlay (EPC) and NFC chip (UID) → encoded at print time, printed here for audit
 * The inspection log on the tag mirrors the record; the record is the authority.
 */
export type SmartTagData = {
  tag_no: string; status: string; kind: string; site_code: string; site_name: string; location_desc: string | null; load_class: string | null; duty: string | null;
  height_m: string | null; restrictions: string | null; rfid_epc: string | null; nfc_uid: string | null; next_inspection_due: string | null; client: string;
  log: { at: string; result: string; by: string | null }[];
};

export async function loadSmartTags(db: Db, where: { tag?: string; site?: string; tags?: string[] }) {
  const list = await rows<Omit<SmartTagData, "log" | "kind"> & { id: string; type: string }>(db,
    `select sc.id, sc.tag_no, sc.status, sc.type, si.code site_code, si.name site_name, sc.location_desc, sc.load_class, sc.duty, sc.height_m, sc.restrictions, sc.rfid_epc, sc.nfc_uid,
       sc.next_inspection_due::text, cc.name client
     from scaffolds sc join sites si on si.id = sc.site_id join client_companies cc on cc.id = sc.client_company_id
     where ($1::text is null or sc.tag_no = $1) and ($2::text is null or si.code = $2) and ($3::text[] is null or sc.tag_no = any($3)) and sc.status <> 'dismantled'
     order by sc.tag_no limit 60`, [where.tag ?? null, where.site ?? null, where.tags ?? null]);
  const logs = await rows<{ scaffold_id: string; at: string; result: string; by: string | null }>(db,
    `select * from (select i.scaffold_id, to_char(i.inspected_at at time zone 'Asia/Riyadh', 'DD Mon') at, i.result, p.full_name by,
       row_number() over (partition by i.scaffold_id order by i.inspected_at desc) rn
     from inspections i left join profiles p on p.id = i.inspector_id where i.scaffold_id = any($1)) x where rn <= 6`, [list.map((x) => x.id)]);
  return list.map((x) => ({ ...x, kind: x.type, log: logs.filter((l) => l.scaffold_id === x.id).reverse() }));
}

const BAND: Record<string, { bg: string; en: string; ar: string }> = {
  green: { bg: "#15803d", en: "SAFE FOR USE", ar: "آمنة للاستخدام" },
  yellow: { bg: "#f2c200", en: "RESTRICTED USE", ar: "استخدام مقيد" },
  red: { bg: "#c81e1e", en: "DO NOT USE", ar: "ممنوع الاستخدام" },
};
const initials = (n: string | null) => (n ? n.split(" ").map((w) => w[0]).join("").slice(0, 3) : "—");

export async function SmartTag({ t, base }: { t: SmartTagData; base: string }) {
  const url = `${base}/s/${t.tag_no}`;
  const qr = await QRCode.toString(url, { type: "svg", margin: 0, errorCorrectionLevel: "Q" });
  const barcode = bwipjs.toSVG({ bcid: "code128", text: t.tag_no, height: 9, includetext: false, paddingwidth: 0, paddingheight: 0 });
  const band = BAND[t.status] ?? { bg: "#64748b", en: "NOT TAGGED · ERECTING", ar: "غير موسومة · قيد التركيب" };
  return (
    <article className="smart-tag w-[105mm] overflow-hidden rounded-lg border-2 border-ink bg-white text-ink print:break-inside-avoid print:rounded-none" data-smart-tag={t.tag_no}>
      <div className="flex items-center justify-between px-3 py-2 text-white" style={{ background: band.bg, color: t.status === "yellow" ? "#141922" : "#fff" }}>
        <div><div className="text-xl font-bold leading-tight tracking-wide">{band.en}</div><div className="text-base font-semibold leading-tight" dir="rtl">{band.ar}</div></div>
        <img src="/brand/rgs-logo.png" alt="RGS" className="h-9 w-9 rounded bg-white p-0.5" />
      </div>
      <div className="grid grid-cols-[1fr_30mm] gap-2 px-3 pt-2">
        <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10.5px] leading-tight">
          <div className="col-span-2"><dt className="text-[8.5px] uppercase text-muted">Tag no. · رقم البطاقة</dt><dd className="font-mono text-xl font-bold">{t.tag_no}</dd></div>
          <div className="col-span-2"><dt className="text-[8.5px] uppercase text-muted">Site · location</dt><dd>{t.site_code} · {t.location_desc ?? "—"}</dd></div>
          <div><dt className="text-[8.5px] uppercase text-muted">Type</dt><dd>{t.kind.replace(/_/g, " ")}</dd></div>
          <div><dt className="text-[8.5px] uppercase text-muted">Height</dt><dd>{t.height_m ? `${Number(t.height_m)} m` : "—"}</dd></div>
          <div className="col-span-2"><dt className="text-[8.5px] uppercase text-muted">Duty / load class</dt><dd className="font-semibold">{t.load_class ?? t.duty ?? "—"}</dd></div>
          {t.restrictions && <div className="col-span-2"><dt className="text-[8.5px] uppercase text-muted">Restriction</dt><dd className="font-semibold">{t.restrictions}</dd></div>}
        </dl>
        <div className="[&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
      </div>
      <div className="px-3 pt-2">
        <div className="h-[11mm] [&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: barcode }} />
        <div className="mt-0.5 flex justify-between font-mono text-[9px]"><span>{t.tag_no}</span><span>Code 128</span></div>
      </div>
      <div className="mx-3 mt-1.5 grid grid-cols-2 gap-1 rounded border border-line p-1.5 font-mono text-[8.5px] leading-tight">
        <div><span className="font-sans font-bold">UHF RFID</span><br />{t.rfid_epc ?? "to be encoded"}</div>
        <div><span className="font-sans font-bold">NFC</span><br />{t.nfc_uid ?? "to be encoded"}</div>
      </div>
      <table className="mx-3 mt-1.5 w-[calc(100%-1.5rem)] border-collapse text-[9px]">
        <thead><tr className="bg-canvas"><th className="border border-line px-1 text-left">Inspected</th><th className="border border-line px-1 text-left">Result</th><th className="border border-line px-1 text-left">By</th><th className="border border-line px-1 text-left">Inspected</th><th className="border border-line px-1 text-left">Result</th><th className="border border-line px-1 text-left">By</th></tr></thead>
        <tbody>{[0, 1, 2].map((r) => (
          <tr key={r}>{[r, r + 3].map((i) => { const l = t.log[i]; return [<td key={`a${i}`} className="h-4 border border-line px-1">{l?.at ?? ""}</td>, <td key={`b${i}`} className="border border-line px-1 uppercase">{l?.result ?? ""}</td>, <td key={`c${i}`} className="border border-line px-1">{l ? initials(l.by) : ""}</td>]; })}</tr>
        ))}</tbody>
      </table>
      <div className="mt-1.5 flex items-center justify-between border-t border-line px-3 py-1 text-[8.5px] text-muted">
        <span>{t.client.replace(" (Sample)", "")} · next inspection {t.next_inspection_due ?? "—"}</span><span>Resa Gulf Scaffolding</span>
      </div>
    </article>
  );
}
