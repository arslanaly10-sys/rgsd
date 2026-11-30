import { ClientTrustPage } from "@/components/tenancy/clients";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ locked?: string }> }) {
  const s = await requireSession("client");
  return <ClientTrustPage s={s} locked={(await searchParams).locked} />;
}
