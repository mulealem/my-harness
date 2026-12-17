import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * App Contract v1 transport shapes and Standard Webhooks verification.
 * Domain-free: what a delivery means is the product's own code.
 */
export const HandleRequest = z.object({
  request_id: z.string(),
  kind: z.string(),
  virtual_now: z.string(),
  payload: z.unknown(),
});
export type HandleRequest = z.infer<typeof HandleRequest>;

export const HandleResponse = z.object({
  request_id: z.string(),
  status: z.enum(["handled", "deferred", "rejected"]),
  served_by_version: z.string(),
  summary: z.string().max(2000),
});
export type HandleResponse = z.infer<typeof HandleResponse>;

export interface WebhookEnvelope {
  type: string;
  timestamp?: string;
  data: Record<string, unknown>;
}

export const WEBHOOK_TOLERANCE_S = 300;

function keyOf(secret: string): Buffer {
  return secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret, "utf8");
}

export function signWebhook(input: { id: string; timestamp: number; rawBody: string; secret: string }): string {
  return `v1,${createHmac("sha256", keyOf(input.secret)).update(`${input.id}.${input.timestamp}.${input.rawBody}`).digest("base64")}`;
}

/** Standard Webhooks: headers webhook-id, webhook-timestamp, webhook-signature over the exact raw body. */
export function verifyWebhookSignature(input: {
  id: string;
  timestamp: string;
  signature: string;
  rawBody: string;
  secret: string;
  nowMs?: number;
}): boolean {
  if (!input.id || !input.signature) return false;
  const seconds = Number(input.timestamp);
  if (!Number.isFinite(seconds)) return false;
  if (Math.abs((input.nowMs ?? Date.now()) - seconds * 1000) > WEBHOOK_TOLERANCE_S * 1000) return false;
  const expected = createHmac("sha256", keyOf(input.secret)).update(`${input.id}.${input.timestamp}.${input.rawBody}`).digest();
  return input.signature
    .split(" ")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1,"))
    .map((part) => Buffer.from(part.slice(3), "base64"))
    .some((candidate) => candidate.length === expected.length && timingSafeEqual(candidate, expected));
}
