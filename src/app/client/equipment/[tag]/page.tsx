import { notFound } from "next/navigation";
import { EquipmentItemPage } from "@/components/equipment-pages";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ params, searchParams }: { params: Promise<{ tag: string }>; searchParams: Promise<{ msg?: string }> }) {
  const s = await requireSession("client");
  const tag = decodeURIComponent((await params).tag).toUpperCase();
  if (!/^[A-Z]{3}-\d{4}$/.test(tag)) notFound();
  return <EquipmentItemPage s={s} tag={tag} msg={(await searchParams).msg} />;
}
