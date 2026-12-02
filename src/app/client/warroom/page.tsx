import { WarRoomPage } from "@/components/signature-pages";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  const s = await requireSession("client");
  return <WarRoomPage s={s} site={((await searchParams).site ?? "SDR").toUpperCase()} />;
}
