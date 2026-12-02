"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { IMPORTS, importEstimate, importFile } from "@/lib/oracle";

const go = (msg: string): never => redirect(`/ops/oracle?msg=${encodeURIComponent(msg)}`);
async function text(f: FormDataEntryValue | null) {
  if (!(f instanceof File) || !f.size) throw new Error("Choose a CSV file.");
  if (f.size > 5 * 1024 * 1024) throw new Error("Files up to 5 MB.");
  return f.text();
}

export async function oracleImportAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  const kind = String(fd.get("kind")) as keyof typeof IMPORTS;
  let msg: string;
  try { if (!(kind in IMPORTS)) throw new Error("Choose what the file is."); const r = await importFile(s, kind, await text(fd.get("file"))); msg = `${r.failed ? "err" : "ok"}:${IMPORTS[kind].label}: ${r.ok} loaded, ${r.skipped} already there, ${r.failed} failed. See the run log below.`; }
  catch (e) { msg = `err:${(e as Error).message}`; }
  revalidatePath("/ops/oracle");
  go(msg);
}

export async function estimateImportAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  let id = "", msg = "";
  try { const r = await importEstimate(s, { clientCompanyId: String(fd.get("client")), title: String(fd.get("title") || "Imported estimate"), text: await text(fd.get("file")) }); id = r.id; msg = `ok:${r.ref} created as a draft with ${r.lines} lines (SAR ${Math.round(r.total).toLocaleString("en-US")} incl. VAT). Review and submit it as usual.`; }
  catch (e) { go(`err:${(e as Error).message}`); }
  redirect(`/ops/quotes/${id}?msg=${encodeURIComponent(msg)}`);
}
