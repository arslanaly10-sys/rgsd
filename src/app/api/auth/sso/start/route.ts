import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { providerFor, startUrl } from "@/lib/sso";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const p = await providerFor(u.searchParams.get("provider") === "rgs" ? "rgs" : (u.searchParams.get("email") ?? ""));
  if (!p) return NextResponse.redirect(new URL(`/login?sso=none`, u.origin));
  const { url, cookie } = await startUrl(p, `${u.origin}/api/auth/sso/callback`);
  (await cookies()).set("rgs_sso", cookie, { httpOnly: true, secure: u.protocol === "https:", sameSite: "lax", maxAge: 600, path: "/api/auth/sso" });
  return NextResponse.redirect(url);
}
