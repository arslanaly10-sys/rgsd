/* Pair a physical edge node with a site: npx tsx scripts/edge-register.ts <SITE_CODE> <NAME> <public_key_b64>
 * Prints the node id to configure on the device (EDGE_NODE_ID). In production this is an admin screen with a
 * one-time pairing code shown on the device; the private key never leaves the device's TPM. */
import { Client } from "pg";

const [site, name, key] = process.argv.slice(2);
if (!site || !name || !/^[A-Za-z0-9+/]{43}=$/.test(key ?? "")) { console.error("usage: edge-register <SITE_CODE> <NAME> <ed25519 public key, base64>"); process.exit(2); }
const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_LOCAL === "1" ? false : { rejectUnauthorized: false } });
(async () => {
  await c.connect();
  const r = await c.query(`insert into edge_nodes (org_id, client_company_id, site_id, name, hardware, public_key, mode)
    select org_id, client_company_id, id, $2, 'Paired device', $3, 'physical' from sites where code = $1 returning id`, [site.toUpperCase(), name, key]);
  if (!r.rowCount) { console.error(`No site ${site}`); process.exit(1); }
  console.log(r.rows[0].id);
  await c.end();
})();
