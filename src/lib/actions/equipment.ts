"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { CHECK_KINDS, CHECKLISTS, recordCheck, requestOffHire, type Kind } from "@/lib/equipment";

const go = (path: string, msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);

export async function checkAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  const tag = String(fd.get("tag")), kind = String(fd.get("kind")) as keyof typeof CHECK_KINDS, eqKind = String(fd.get("eq_kind")) as Kind;
  const items: Record<string, "pass" | "fail"> = {};
  for (const [code] of CHECKLISTS[eqKind] ?? []) items[code] = fd.get(`item_${code}`) === "fail" ? "fail" : "pass";
  let msg: string;
  try { const r = await recordCheck(s, tag, { kind, items, notes: String(fd.get("notes") ?? ""), reader: String(fd.get("reader") ?? "manual") }); msg = r.result === "pass" ? `ok:${CHECK_KINDS[kind]} recorded: pass.` : `err:${CHECK_KINDS[kind]} failed: ${tag} is out of service and the client has been told.`; }
  catch (e) { msg = `err:${(e as Error).message}`; }
  revalidatePath(`/ops/equipment/${tag}`);
  go(`/ops/equipment/${tag}`, msg);
}

export async function offHireAction(fd: FormData) {
  const s = await requireSession("client"); assertCanAct(s);
  let msg: string;
  try { await requestOffHire(s, String(fd.get("id"))); msg = "ok:Off-hire requested. RGS logistics will schedule the collection; rental stops on the collection date."; }
  catch (e) { msg = `err:${(e as Error).message}`; }
  revalidatePath("/client/rental");
  go("/client/rental", msg);
}
