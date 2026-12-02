import { getSession } from "@/lib/auth";
import { EXPORTS, exportFile } from "@/lib/oracle";

export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const s = await getSession();
  if (!s?.isStaff) return new Response("Sign in", { status: 401 });
  const { kind } = await params;
  if (!(kind in EXPORTS)) return new Response("Not found", { status: 404 });
  const u = new URL(req.url);
  const d = (k: string, def: string) => (/^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get(k) ?? "") ? u.searchParams.get(k)! : def);
  const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  const r = await exportFile(s, kind as keyof typeof EXPORTS, d("from", new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10)), d("to", today));
  return new Response(r.csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${r.name}"` } });
}
