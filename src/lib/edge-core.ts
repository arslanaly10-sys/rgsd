/*
 * Field ledger primitives, shared by the cloud (Next.js), the seed and the cross-language tests.
 * The Python edge service (services/edge) implements exactly the same canonical form, hash and signature.
 *
 *   body      = { node, seq, kind, reader, device_id, badge_id, tag_ref, payload, recorded_at, prev_hash }
 *   canonical = JSON with keys sorted at every level, no whitespace, UTF-8, nulls kept
 *   hash      = hex(sha256(canonical))
 *   signature = base64(ed25519_sign(node_private_key, hash as UTF-8 bytes))
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";

export const EVENT_KINDS = ["tag_read", "inspection", "zone_entry", "zone_exit", "muster_start", "muster_checkin", "muster_clear", "node_boot"] as const;
export const READERS = ["uhf_rfid", "nfc", "ble", "laser_barcode", "manual", "system"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export type Reader = (typeof READERS)[number];

export type EventBody = {
  node: string; seq: number; kind: EventKind; reader: Reader;
  device_id: string | null; badge_id: string | null; tag_ref: string | null;
  payload: Record<string, unknown>; recorded_at: string; prev_hash: string;
};
export type SignedEvent = EventBody & { hash: string; signature: string };

export function canonical(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  if (typeof v === "number" && !Number.isInteger(v)) throw new Error("Ledger payloads carry integers only (scale decimals, e.g. millimetres).");
  return JSON.stringify(v);
}

export const bodyOf = (e: EventBody): EventBody => ({
  node: e.node, seq: e.seq, kind: e.kind, reader: e.reader, device_id: e.device_id ?? null, badge_id: e.badge_id ?? null,
  tag_ref: e.tag_ref ?? null, payload: e.payload ?? {}, recorded_at: e.recorded_at, prev_hash: e.prev_hash,
});

export const hashOf = (e: EventBody) => createHash("sha256").update(canonical(bodyOf(e)), "utf8").digest("hex");

export function newKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32); // raw 32-byte key, same as Python's Raw encoding
  return { publicKey: raw.toString("base64"), privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64") };
}

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const pub = (b64: string) => createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(b64, "base64")]), format: "der", type: "spki" });

export function signEvent(e: EventBody, privateKeyB64: string): SignedEvent {
  const body = bodyOf(e);
  const hash = hashOf(body);
  const key = createPrivateKey({ key: Buffer.from(privateKeyB64, "base64"), format: "der", type: "pkcs8" });
  return { ...body, hash, signature: sign(null, Buffer.from(hash, "utf8"), key).toString("base64") };
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export function verifyEvent(e: SignedEvent, publicKeyB64: string, expectPrev?: string, expectSeq?: number): VerifyResult {
  if (expectSeq !== undefined && e.seq !== expectSeq) return { ok: false, reason: `sequence gap: expected #${expectSeq}, got #${e.seq}` };
  if (expectPrev !== undefined && e.prev_hash !== expectPrev) return { ok: false, reason: `chain broken at #${e.seq}: previous hash does not match` };
  if (hashOf(e) !== e.hash) return { ok: false, reason: `record #${e.seq} was altered: its hash no longer matches its content` };
  try {
    if (!verify(null, Buffer.from(e.hash, "utf8"), pub(publicKeyB64), Buffer.from(e.signature, "base64"))) return { ok: false, reason: `record #${e.seq} has an invalid signature` };
  } catch { return { ok: false, reason: `record #${e.seq} has an unreadable signature` }; }
  return { ok: true };
}

/** Verify a whole chain from genesis (or from a known head). Returns how many records verified and the first fault. */
export function verifyChain(events: SignedEvent[], publicKeyB64: string, start = { seq: 0, hash: "GENESIS" }) {
  let prev = start.hash, seq = start.seq;
  for (const e of events) {
    const r = verifyEvent(e, publicKeyB64, prev, seq + 1);
    if (!r.ok) return { verified: seq - start.seq, fault: r.reason, faultSeq: e.seq };
    prev = e.hash; seq = e.seq;
  }
  return { verified: events.length, fault: null as string | null, faultSeq: null as number | null, head: { seq, hash: prev } };
}
