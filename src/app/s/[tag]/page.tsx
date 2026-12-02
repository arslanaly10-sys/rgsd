import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";

/** Target of the QR code on every smart tag: send the reader to the live record they're allowed to see. */
export default async function Resolve({ params }: { params: Promise<{ tag: string }> }) {
  const tag = decodeURIComponent((await params).tag).toUpperCase();
  if (!/^[A-Z]{3}-\d{4}$/.test(tag)) notFound();
  const s = await getSession();
  if (!s) redirect(`/login?next=${encodeURIComponent(`/s/${tag}`)}`);
  redirect(s.isStaff ? `/ops/scaffolds/${tag}` : `/client/scaffolds/${tag}`);
}
