import { CommandCentre } from "@/components/command/page";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Command centre" };

export default async function Page({ searchParams }: { searchParams: Promise<{ days?: string; site?: string }> }) {
  const s = await requireSession("client");
  const q = await searchParams;
  const days = [30, 90, 180].includes(Number(q.days)) ? Number(q.days) : 90;
  return <CommandCentre s={s} days={days} site={q.site?.toUpperCase() || undefined} />;
}
