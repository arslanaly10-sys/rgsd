import { ShipmentsPage } from "@/components/signature-pages";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const s = await requireSession("client");
  return <ShipmentsPage s={s} msg={(await searchParams).msg} />;
}
