import { SchedulesPage } from "@/components/command/reports";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const s = await requireSession("staff");
  return <SchedulesPage s={s} msg={(await searchParams).msg} />;
}
