"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { addDelay, buildDiary, resolveLine, reviewDiary, submitDiary } from "@/lib/diary";

const back = (fd: FormData) => String(fd.get("back"));
async function run(fd: FormData, fn: () => Promise<string>) {
  let msg: string;
  try { msg = `ok:${await fn()}`; } catch (e) { msg = `err:${(e as Error).message}`; }
  const b = back(fd);
  revalidatePath(b.split("?")[0]);
  redirect(`${b}${b.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);
}

export async function buildDiaryAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  const day = String(fd.get("day"));
  await run(fd, async () => { await buildDiary(s, String(fd.get("project")), day); return `Diary for ${day} built from the day's records.`; });
}
export async function delayAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  await run(fd, async () => { await addDelay(s, String(fd.get("diary")), { cause: String(fd.get("cause")), text: String(fd.get("text") ?? ""), hours: Number(fd.get("hours")) || 0 }); return "Delay added."; });
}
export async function submitDiaryAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  await run(fd, async () => { await submitDiary(s, String(fd.get("diary")), { name: String(fd.get("name") ?? ""), weather: String(fd.get("weather") ?? ""), summary: String(fd.get("summary") ?? "") }); return "Signed and sent to the client for approval."; });
}
export async function reviewDiaryAction(fd: FormData) {
  const s = await requireSession("client"); assertCanAct(s);
  const disputes: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith("dispute_") && fd.get(`flag_${k.slice(8)}`) === "1") disputes[k.slice(8)] = String(v);
  await run(fd, async () => {
    const r = await reviewDiary(s, String(fd.get("diary")), { disputes, name: String(fd.get("name") ?? ""), comment: String(fd.get("comment") ?? "") });
    return r.status === "approved" ? "Diary approved and signed." : `Signed with ${r.disputed} disputed line(s). RGS has been notified.`;
  });
}
export async function resolveLineAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  await run(fd, async () => {
    const h = String(fd.get("hours") ?? "").trim();
    const r = await resolveLine(s, String(fd.get("line")), { resolution: String(fd.get("resolution") ?? ""), hours: h ? Number(h) : null });
    return r.remaining ? `Settled. ${r.remaining} disputed line(s) left.` : "All disputes settled; sent back to the client to re-approve.";
  });
}
