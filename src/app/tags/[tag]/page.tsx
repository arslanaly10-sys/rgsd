import Link from "next/link";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { PrintButton } from "@/components/print-button";
import { loadSmartTags, SmartTag } from "@/components/smart-tag";
import { requireSession } from "@/lib/auth";
import { withUser } from "@/lib/db";

/** One printable smart tag (A6): QR, Code 128, RFID EPC and NFC UID. */
export default async function Label({ params }: { params: Promise<{ tag: string }> }) {
  const s = await requireSession("staff");
  const tag = decodeURIComponent((await params).tag).toUpperCase();
  if (!/^[A-Z]{3}-\d{4}$/.test(tag)) notFound();
  const [t] = await withUser(s, (db) => loadSmartTags(db, { tag }));
  if (!t) notFound();
  const h = await headers();
  const base = process.env.APP_URL || `https://${h.get("host")}`;
  return (
    <div className="min-h-dvh bg-canvas p-6 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-[105mm] items-center justify-between print:hidden"><Link href={`/ops/scaffolds/${t.tag_no}`} className="text-sm text-muted">← Back</Link><PrintButton label="Print tag" /></div>
      <div className="mx-auto w-fit"><SmartTag t={t} base={base} /></div>
    </div>
  );
}
