import { DailyReportPage } from "@/components/command/reports";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ site?: string; date?: string }> }) {
  const s = await requireSession("client");
  const q = await searchParams;
  return <DailyReportPage s={s} site={q.site?.toUpperCase() || undefined} date={q.date} />;
}
