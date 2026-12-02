import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { one, withSystem } from "./db";

/*
 * Single sign-on with OpenID Connect (authorization code + PKCE).
 *  - RGS staff: Microsoft 365 / Entra ID (env SSO_RGS_ISSUER, SSO_RGS_CLIENT_ID, SSO_RGS_CLIENT_SECRET).
 *  - Customers: their own identity provider, found by email domain (client_companies.sso: issuer + client_id;
 *    the secret is read from env SSO_SECRET_<COMPANY_DOMAIN> and never stored in the database).
 * The ID token comes straight from the provider's token endpoint over TLS (OIDC Core 3.1.3.7), then its issuer,
 * audience, nonce and expiry are checked. A person must already exist in OneSite (invited) to sign in.
 */
export type Provider = { key: string; issuer: string; clientId: string; secret: string; label: string };

const envKey = (domain: string) => `SSO_SECRET_${domain.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

export async function providerFor(emailOrKey: string): Promise<Provider | null> {
  if (emailOrKey === "rgs") {
    const { SSO_RGS_ISSUER: issuer, SSO_RGS_CLIENT_ID: clientId, SSO_RGS_CLIENT_SECRET: secret } = process.env;
    return issuer && clientId && secret ? { key: "rgs", issuer, clientId, secret, label: "Microsoft 365 (RGS)" } : null;
  }
  const domain = emailOrKey.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  const c = await withSystem((db) => one<{ name: string; sso: { protocol?: string; issuer?: string; client_id?: string } }>(db, "select name, sso from client_companies where lower(email_domain) = $1", [domain]));
  const secret = process.env[envKey(domain)];
  if (!c?.sso?.issuer || !c.sso.client_id || c.sso.protocol !== "oidc" || !secret) return null;
  return { key: `domain:${domain}`, issuer: c.sso.issuer, clientId: c.sso.client_id, secret, label: c.name };
}

export function ssoStatus() {
  return { rgs: Boolean(process.env.SSO_RGS_ISSUER && process.env.SSO_RGS_CLIENT_ID && process.env.SSO_RGS_CLIENT_SECRET) };
}

async function discovery(issuer: string) {
  const r = await fetch(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`, { cache: "no-store" });
  if (!r.ok) throw new Error("Identity provider unreachable.");
  return (await r.json()) as { authorization_endpoint: string; token_endpoint: string; issuer: string };
}

const b64url = (b: Buffer) => b.toString("base64url");

export async function startUrl(p: Provider, redirectUri: string) {
  const d = await discovery(p.issuer);
  const state = b64url(randomBytes(24)), nonce = b64url(randomBytes(24)), verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const u = new URL(d.authorization_endpoint);
  u.search = new URLSearchParams({ client_id: p.clientId, response_type: "code", scope: "openid email profile", redirect_uri: redirectUri, state, nonce, code_challenge: challenge, code_challenge_method: "S256" }).toString();
  return { url: u.toString(), cookie: JSON.stringify({ k: p.key, state, nonce, verifier }) };
}

export async function finish(p: Provider, redirectUri: string, code: string, saved: { nonce: string; verifier: string }) {
  const d = await discovery(p.issuer);
  const r = await fetch(d.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: p.clientId, client_secret: p.secret, code_verifier: saved.verifier }) });
  if (!r.ok) throw new Error("The identity provider refused the sign-in.");
  const t = (await r.json()) as { id_token?: string };
  const claims = JSON.parse(Buffer.from((t.id_token ?? "").split(".")[1] ?? "", "base64url").toString() || "{}") as { iss?: string; aud?: string | string[]; nonce?: string; exp?: number; email?: string; preferred_username?: string; upn?: string };
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== d.issuer || !aud.includes(p.clientId) || claims.nonce !== saved.nonce || !claims.exp || claims.exp * 1000 < Date.now()) throw new Error("The sign-in token could not be verified.");
  const email = (claims.email ?? claims.preferred_username ?? claims.upn ?? "").toLowerCase();
  if (!email.includes("@")) throw new Error("The identity provider did not share an email address.");
  const prof = await withSystem((db) => one<{ id: string; status: string }>(db, "select id, status from profiles where lower(email) = $1", [email]));
  if (!prof || prof.status === "disabled") throw new Error("You don't have access to OneSite yet. Ask your RGS contact for an invitation.");
  if (prof.status === "invited") await withSystem((db) => db.query("update profiles set status = 'active' where id = $1", [prof.id]));
  return prof.id;
}
