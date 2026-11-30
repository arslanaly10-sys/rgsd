/* Verify a chain exported from an edge node: npx tsx scripts/verify-chain.ts chain.json  ({ public_key, events }) */
import { readFileSync } from "node:fs";
import { verifyChain, type SignedEvent } from "../src/lib/edge-core";

const { public_key, events } = JSON.parse(readFileSync(process.argv[2], "utf8")) as { public_key: string; events: SignedEvent[] };
const r = verifyChain(events, public_key);
console.log(JSON.stringify(r));
process.exit(r.fault ? 1 : 0);
