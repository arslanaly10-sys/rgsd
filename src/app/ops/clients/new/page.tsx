import { NewClientPage } from "@/components/tenancy/clients";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string; opportunity?: string }> }) {
  const s = await requireSession("staff");
  const q = await searchParams;
  return <NewClientPage s={s} opportunity={q.opportunity} msg={q.msg} />;
}
