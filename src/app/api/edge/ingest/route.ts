import { NextResponse } from "next/server";
import { z } from "zod";
import { one, withSystem } from "@/lib/db";
import { EdgeError, ingestBatch, SignedEventIn } from "@/lib/edge";

/*
 * Batch sync from a physical edge node. No user session: each record is authenticated by the node's ed25519
 * signature and placed by its hash chain, so a replayed, reordered, altered or forged record is refused.
 */
export const maxDuration = 60;
const Batch = z.object({ events: z.array(SignedEventIn).min(1).max(500) });

export async function GET(req: Request) {
  const node = new URL(req.url).searchParams.get("node") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(node)) return NextResponse.json({ error: "node is required" }, { status: 400 });
  const n = await withSystem((db) => one<{ last_seq: string; last_hash: string; status: string }>(db, "select last_seq, last_hash, status from edge_nodes where id = $1", [node]));
  if (!n) return NextResponse.json({ error: "Unknown edge node." }, { status: 404 });
  return NextResponse.json({ last_seq: Number(n.last_seq), last_hash: n.last_hash, status: n.status });
}

export async function POST(req: Request) {
  const node = req.headers.get("x-edge-node") ?? "";
  const body = Batch.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Malformed batch.", issues: body.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  try {
    return NextResponse.json(await ingestBatch(node, body.data.events));
  } catch (e) {
    if (e instanceof EdgeError) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status });
    console.error("[edge ingest]", e);
    return NextResponse.json({ error: "The cloud could not store this batch. The edge keeps it and retries." }, { status: 500 });
  }
}
