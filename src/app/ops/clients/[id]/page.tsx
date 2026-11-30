import { notFound } from "next/navigation";
import { ClientDetailPage } from "@/components/tenancy/clients";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const s = await requireSession("staff");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  return <ClientDetailPage s={s} id={id} msg={(await searchParams).msg} />;
}
