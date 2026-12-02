"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { advanceShipment, gateCheck } from "@/lib/signature";

export async function advanceShipmentAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  let msg: string;
  try { const next = await advanceShipment(s, String(fd.get("ref")), { name: String(fd.get("name") ?? ""), via: String(fd.get("via") ?? "") }); msg = `ok:${fd.get("ref")} → ${next.replace("_", " ")}.`; }
  catch (e) { msg = `err:${(e as Error).message}`; }
  revalidatePath("/ops/shipments");
  redirect(`/ops/shipments?msg=${encodeURIComponent(msg)}`);
}

export async function gateAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  const site = String(fd.get("site")), badge = String(fd.get("badge") ?? "");
  let q: string;
  try { const r = await gateCheck(s, site, badge, String(fd.get("reader") ?? "nfc")); q = `result=${r.result}&badge=${encodeURIComponent(badge)}&why=${encodeURIComponent(r.reasons.join("|"))}&who=${encodeURIComponent(r.worker?.full_name ?? "")}`; }
  catch (e) { q = `msg=${encodeURIComponent(`err:${(e as Error).message}`)}`; }
  revalidatePath("/ops/gate");
  redirect(`/ops/gate?site=${site}&${q}`);
}
