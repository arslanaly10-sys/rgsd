"use server";
import { redirect } from "next/navigation";
import { assertCanAct, requireSession } from "@/lib/auth";
import { acknowledge, badgeSignIn, kioskSignOut, kioskWorkerId, setWorkerPin } from "@/lib/kiosk";

const go = (msg: string) => redirect(`/field/kiosk?msg=${encodeURIComponent(msg)}`);

export async function badgeSignInAction(fd: FormData) {
  const s = await requireSession("staff");
  let msg: string;
  try { msg = `ok:Welcome, ${await badgeSignIn(s, String(fd.get("badge") ?? ""), String(fd.get("pin") ?? ""))}.`; } catch (e) { msg = `err:${(e as Error).message}`; }
  go(msg);
}
export async function setPinAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  let msg: string;
  try { msg = `ok:PIN set for ${await setWorkerPin(s, String(fd.get("badge") ?? ""), String(fd.get("pin") ?? ""))}.`; } catch (e) { msg = `err:${(e as Error).message}`; }
  go(msg);
}
export async function acknowledgeAction(fd: FormData) {
  const s = await requireSession("staff");
  const w = await kioskWorkerId(s);
  if (!w) go("err:Your session ended. Tap your badge again.");
  const response = fd.get("response") === "query" ? "query" : "agree";
  let msg: string;
  try { await acknowledge(s, w!, { projectId: String(fd.get("project")), day: String(fd.get("day")), response, note: String(fd.get("note") ?? "") }); msg = response === "agree" ? "ok:Thank you. Your hours are confirmed." : "ok:Your query was sent to the supervisor."; }
  catch (e) { msg = `err:${(e as Error).message}`; }
  go(msg);
}
export async function kioskDoneAction() {
  await requireSession("staff");
  await kioskSignOut();
  go("ok:Signed out. Next worker, tap your badge.");
}
