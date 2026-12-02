import Link from "next/link";
import { headers } from "next/headers";
import { PrintButton } from "@/components/print-button";
import { loadSmartTags, SmartTag } from "@/components/smart-tag";
import { requireSession } from "@/lib/auth";
import { rows, withUser } from "@/lib/db";

export const metadata = { title: "Print smart tags" };

/** A4 sheet of smart tags for a site (two per row), ready to print on synthetic tag stock and encode. */
export default async function PrintSheet({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  const s = await requireSession("staff");
  const site = (await searchParams).site?.toUpperCase();
  const { tags, sites } = await withUser(s, async (db) => ({
    tags: site ? await loadSmartTags(db, { site }) : [],
    sites: await rows<{ code: string; name: string; n: number }>(db, "select si.code, si.name, count(sc.*)::int n from sites si join scaffolds sc on sc.site_id = si.id and sc.status <> 'dismantled' group by si.code, si.name order by si.code"),
  }));
  const h = await headers();
  const base = process.env.APP_URL || `https://${h.get("host")}`;
  return (
    <div className="min-h-dvh bg-canvas p-6 print:bg-white print:p-0" dir="ltr" lang="en">
      <div className="mx-auto mb-4 flex max-w-[220mm] flex-wrap items-center gap-2 print:hidden">
        <Link href="/ops/scaffolds" className="me-2 text-sm text-muted">← Scaffold tags</Link>
        {sites.map((x) => <Link key={x.code} href={`/tags/print?site=${x.code}`} className={`rounded-full px-3 py-1 font-mono text-xs font-semibold ${site === x.code ? "bg-ink text-white" : "border border-line bg-panel"}`}>{x.code} · {x.n}</Link>)}
        <span className="flex-1" />{tags.length > 0 && <PrintButton label={`Print ${tags.length} tags`} />}
      </div>
      {!site && <p className="mx-auto max-w-[220mm] text-sm text-muted">Choose a site. Each tag carries a QR code, a Code 128 barcode for laser scanners, and the UHF RFID EPC and NFC UID to encode at print time.</p>}
      <div className="mx-auto grid w-fit grid-cols-1 gap-4 md:grid-cols-2 print:grid-cols-2 print:gap-2" data-tag-sheet>
        {tags.map((t) => <SmartTag key={t.tag_no} t={t} base={base} />)}
      </div>
    </div>
  );
}
