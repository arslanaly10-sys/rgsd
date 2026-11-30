import { getSession } from "@/lib/auth";
import { one, withUser } from "@/lib/db";
import { getFile } from "@/lib/storage";
import { samplePdf } from "@/lib/sample-pdf";

/** Download a shared-folder file only if the signed-in user can see its row: a customer sees its own projects' shared files only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s) return new Response("Sign in", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const f = await withUser(s, (db) => one<{ storage_path: string | null; mime: string | null; title: string; generated: { lines: string[] } | null }>(db, "select storage_path, mime, title, generated from project_files where id = $1", [id]));
  if (!f || (!f.storage_path && !f.generated)) return new Response("Not found", { status: 404 });
  const data = f.storage_path ? await getFile(f.storage_path) : samplePdf(f.title, f.generated!.lines);
  const ext = f.storage_path ? f.storage_path.split(".").pop() : "pdf";
  return new Response(new Uint8Array(data), {
    headers: { "content-type": f.mime || "application/octet-stream", "cache-control": "private, max-age=600", "x-content-type-options": "nosniff",
      "content-disposition": `attachment; filename="${encodeURIComponent(f.title.replace(/\.[a-z0-9]+$/i, ""))}.${ext}"` },
  });
}
