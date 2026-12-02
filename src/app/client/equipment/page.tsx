import { EquipmentPage } from "@/components/equipment-pages";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ kind?: string; msg?: string }> }) {
  const s = await requireSession("client");
  const q = await searchParams;
  return <EquipmentPage s={s} kind={q.kind} msg={q.msg} />;
}
