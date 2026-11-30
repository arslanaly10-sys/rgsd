"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertCanAct, requireSession } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { CATEGORIES, intakeDailyFile, shareDocument, type Category } from "@/lib/intake";

const go = (path: string, msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);
const asFile = async (f: File) => ({ name: f.name, data: Buffer.from(await f.arrayBuffer()), mime: f.type });

/** RGS drops the day's files; each is read and applied, and the result page lists every rejected row with its reason. */
export async function intakeAction(fd: FormData) {
  const s = await requireSession("staff");
  assertCanAct(s);
  const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 10);
  if (!files.length) go("/ops/intake", "err:Choose at least one file.");
  const ids: string[] = [];
  let ok = 0, bad = 0;
  for (const f of files) {
    if (f.size > 10 * 1024 * 1024) { bad++; continue; }
    if (!/\.(csv|xlsx)$/i.test(f.name)) { bad++; continue; }
    const r = await intakeDailyFile(s, await asFile(f));
    ids.push(r.batchId); ok += r.accepted; bad += r.rejected;
  }
  revalidatePath("/ops/intake");
  go(`/ops/intake?batches=${ids.join(",")}`, `${bad ? "err" : "ok"}:${ok} row(s) applied${bad ? `, ${bad} need fixing` : ""} from ${files.length} file(s).`);
}

export async function shareAction(fd: FormData) {
  const s = await requireSession("staff");
  assertCanAct(s);
  const projectId = String(fd.get("project"));
  const back = String(fd.get("back") || `/ops/projects/${projectId}?tab=folder`);
  const file = fd.get("file");
  const category = String(fd.get("category")) as Category;
  if (!(file instanceof File) || !file.size) go(back, "err:Choose a file.");
  if (!(category in CATEGORIES)) go(back, "err:Choose what the document is.");
  let msg: string;
  try {
    await shareDocument(s, { projectId, category, title: String(fd.get("title") || (file as File).name), file: await asFile(file as File), visible: fd.get("visible") !== "0", recordDate: String(fd.get("date") || "") || undefined });
    msg = `ok:${CATEGORIES[category][0]} shared${fd.get("visible") === "0" ? " (RGS only)" : " with the customer, who has been notified"}.`;
  } catch (e) { msg = `err:${(e as Error).message}`; }
  revalidatePath(back.split("?")[0]);
  go(back, msg);
}

export async function fileVisibilityAction(fd: FormData) {
  const s = await requireSession("staff");
  assertCanAct(s);
  const back = String(fd.get("back"));
  await withUser(s, (db) => db.query("update project_files set visible_to_client = not visible_to_client where id = $1", [String(fd.get("id"))]));
  revalidatePath(back.split("?")[0]);
  go(back, "ok:Visibility changed.");
}
