import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createSession } from "@/lib/auth";
import { finish, providerFor } from "@/lib/sso";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const jar = await cookies();
  const saved = JSON.parse(jar.get("rgs_sso")?.value ?? "{}") as { k?: string; state?: string; nonce?: string; verifier?: string };
  jar.delete("rgs_sso");
  const fail = (m: string) => NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(m)}`, u.origin));
  if (!saved.k || !saved.state || u.searchParams.get("state") !== saved.state || !u.searchParams.get("code")) return fail("Sign-in expired. Try again.");
  const p = await providerFor(saved.k === "rgs" ? "rgs" : `x@${saved.k.replace(/^domain:/, "")}`);
  if (!p) return fail("Single sign-on is not configured.");
  try {
    const id = await finish(p, `${u.origin}/api/auth/sso/callback`, u.searchParams.get("code")!, { nonce: saved.nonce!, verifier: saved.verifier! });
    await createSession(id);
    return NextResponse.redirect(new URL("/", u.origin));
  } catch (e) { return fail((e as Error).message); }
}
