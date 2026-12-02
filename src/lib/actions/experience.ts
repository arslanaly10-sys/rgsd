"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { partnerReport } from "@/lib/experience";

export async function partnerReportAction(fd: FormData) {
  const s = await requireSession("client"); assertCanAct(s);
  const f = fd.get("file");
  let msg: string;
  try {
    if (!(f instanceof File) || !f.size) throw new Error("Attach the report (PDF).");
    const r = await partnerReport(s, String(fd.get("equipment")), { result: fd.get("result") === "fail" ? "fail" : "pass", notes: String(fd.get("notes") ?? ""), file: { name: f.name, data: Buffer.from(await f.arrayBuffer()), mime: f.type } });
    msg = `ok:Report recorded for ${r.tag}. RGS has been notified.`;
  } catch (e) { msg = `err:${(e as Error).message}`; }
  revalidatePath("/client/partner");
  redirect(`/client/partner?msg=${encodeURIComponent(msg)}`);
}
