import { EdgePage } from "@/components/field/edge-page";
import { requireSession } from "@/lib/auth";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ node?: string; msg?: string }> }) {
  const s = await requireSession("client");
  if (s.trustLevel < 3) redirect("/client/trust?locked=field_ledger");
  const q = await searchParams;
  return <EdgePage s={s} node={q.node} msg={q.msg} />;
}
