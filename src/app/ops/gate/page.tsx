import { GatePage } from "@/components/signature-pages";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ site?: string; result?: string; who?: string; why?: string; badge?: string; msg?: string }> }) {
  const s = await requireSession("staff");
  return <GatePage s={s} {...(await searchParams)} />;
}
