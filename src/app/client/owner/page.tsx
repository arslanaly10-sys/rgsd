import { OwnerPage } from "@/components/experience-pages";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
export default async function Page() { const s = await requireSession("client"); return <OwnerPage s={s} />; }
