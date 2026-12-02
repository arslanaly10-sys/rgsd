"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { applyDocument, readDocument } from "@/lib/ocr";

const go = (path: string, msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);

export async function ocrUploadAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  const f = fd.get("file");
  if (!(f instanceof File) || !f.size) go("/ops/paper", "err:Choose a photo or scan.");
  let id = "", msg = "";
  try {
    const r = await readDocument(s, { name: (f as File).name, data: Buffer.from(await (f as File).arrayBuffer()), mime: (f as File).type });
    id = r.id; msg = `ok:Read as ${r.kind.replace("_", " ")}. ${r.low ? `${r.low} value(s) need checking (highlighted).` : "Everything read with high confidence; please confirm."}${r.mode === "mock" ? " (Sample reading: AI is in demo mode.)" : ""}`;
  } catch (e) { go("/ops/paper", `err:${(e as Error).message}`); }
  revalidatePath("/ops/paper");
  go(`/ops/paper/${id}`, msg);
}

export async function ocrApplyAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  const id = String(fd.get("id"));
  const rows: Record<string, string>[] = [];
  for (const [k, v] of fd.entries()) {
    const m = k.match(/^r(\d+)_(\w+)$/);
    if (!m) continue;
    (rows[Number(m[1])] ??= {})[m[2]] = String(v).trim();
  }
  let msg: string;
  try {
    const r = await applyDocument(s, id, { projectId: String(fd.get("project")), date: String(fd.get("date")), docNo: String(fd.get("doc_no") ?? ""), rows: rows.filter(Boolean) });
    msg = `ok:${r.rows} row(s) applied to ${r.ref}. The scan is filed in the project's shared folder.`;
  } catch (e) { go(`/ops/paper/${id}`, `err:${(e as Error).message}`); }
  revalidatePath("/ops/paper");
  go(`/ops/paper/${id}`, msg!);
}

export async function ocrRejectAction(fd: FormData) {
  const s = await requireSession("staff"); assertCanAct(s);
  await withUser(s, (db) => db.query("update ocr_documents set status = 'rejected', reviewed_by = $2 where id = $1 and status = 'needs_review'", [String(fd.get("id")), s.id]));
  revalidatePath("/ops/paper");
  go("/ops/paper", "ok:Rejected. Nothing was applied.");
}
