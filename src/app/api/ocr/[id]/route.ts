import { getSession } from "@/lib/auth";
import { one, withUser } from "@/lib/db";
import { getFile } from "@/lib/storage";

/** The original scan, for the reviewer (RGS staff only, by RLS). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s?.isStaff) return new Response("Sign in", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const d = await withUser(s, (db) => one<{ storage_path: string; mime: string }>(db, "select storage_path, mime from ocr_documents where id = $1", [id]));
  if (!d) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(await getFile(d.storage_path)), { headers: { "content-type": d.mime, "cache-control": "private, max-age=600", "x-content-type-options": "nosniff" } });
}
