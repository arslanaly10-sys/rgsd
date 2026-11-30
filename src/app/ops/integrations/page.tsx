import { ConnectorsPage } from "@/components/tenancy/crm";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string; run?: string }> }) {
  const s = await requireSession("staff");
  const q = await searchParams;
  return <ConnectorsPage s={s} run={q.run} msg={q.msg} />;
}
