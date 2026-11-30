import { getSession } from "@/lib/auth";

/* Example daily files in the shape the intake reads. Columns can be in any order; extra columns are ignored. */
const T: Record<string, string> = {
  timesheet: "Project No,Date,Employee No,Name,Trade,Hours\nPRJ-26-004,{d},RGS-2007,Ramon Cruz,Insulator,10\nPRJ-26-004,{d},RGS-2008,Naveen Kumar,Insulator,10\nPRJ-26-005,{d},RGS-2001,Abdullah Al-Harbi,Waterproofing foreman,9\n",
  work_done: "Project No,Date,Area,Qty,Stage,Notes\nPRJ-26-004,{d},IN-K1,35,,Cellar deck piping cladded\nPRJ-26-005,{d},WP-B12,60,,B2 wall tanking\n",
  materials: "Project No,Date,Item,Qty,UOM,Status\nPRJ-26-004,{d},Mineral wool 50 mm,120,m2,On site\nPRJ-26-004,{d},Aluminium cladding 0.7 mm,80,m2,On site\nPRJ-26-004,{d},Scaffold board 3.9 m,6,each,Damaged\n",
  delivery: "Project No,Date,DN No,Item,Qty,UOM,Direction\nPRJ-26-004,{d},DN-26-1187,Tube 6 m,40,each,In\nPRJ-26-004,{d},DN-26-1187,Double coupler,160,each,In\nPRJ-26-005,{d},DN-26-1190,PVC membrane 1.5 mm,8,roll,In\n",
};

export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const s = await getSession();
  if (!s?.isStaff) return new Response("Sign in", { status: 401 });
  const { kind } = await params;
  const body = T[kind];
  if (!body) return new Response("Not found", { status: 404 });
  const d = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  return new Response(body.replaceAll("{d}", d), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="onesite_${kind}_template.csv"` } });
}
