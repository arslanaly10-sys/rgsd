import { ControlRoomPage } from "@/components/experience-pages";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Control room" };
export default async function Page({ searchParams }: { searchParams: Promise<{ site?: string }> }) { const s = await requireSession(); return <ControlRoomPage s={s} site={(await searchParams).site?.toUpperCase()} />; }
