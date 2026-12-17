import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Standard Webhooks signatures (the scheme the Factory contract uses for HTTP
 * calls and the one products use on /webhook):
 *   HMAC-SHA256(key, "<id>.<timestamp>.<raw body>"), "v1,<base64>" in webhook-signature.
 * A secret starting "whsec_" is base64 after the prefix; any other is raw UTF-8.
 */

export const TIMESTAMP_TOLERANCE_S = 300;

export function newWebhookId(): string {
  return `msg_${randomBytes(12).toString("hex")}`;
}

export function newWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("base64")}`;
}

function keyOf(secret: string): Buffer {
  return secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret, "utf8");
}

export function signStandardWebhook(input: { id: string; timestamp: number; rawBody: string; secret: string }): string {
  return `v1,${createHmac("sha256", keyOf(input.secret)).update(`${input.id}.${input.timestamp}.${input.rawBody}`).digest("base64")}`;
}

export function verifyStandardWebhook(input: {
  id: string;
  timestamp: string;
  signature: string;
  rawBody: string;
  secret: string;
  nowMs?: number;
  toleranceS?: number;
}): boolean {
  const seconds = Number(input.timestamp);
  if (!input.id || !input.signature || !Number.isFinite(seconds)) return false;
  const now = input.nowMs ?? Date.now();
  if (Math.abs(now - seconds * 1000) > (input.toleranceS ?? TIMESTAMP_TOLERANCE_S) * 1000) return false;
  const expected = createHmac("sha256", keyOf(input.secret)).update(`${input.id}.${input.timestamp}.${input.rawBody}`).digest();
  return input.signature
    .split(" ")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1,"))
    .map((part) => Buffer.from(part.slice(3), "base64"))
    .some((candidate) => candidate.length === expected.length && timingSafeEqual(candidate, expected));
}

export function signedHeaders(input: { id: string; rawBody: string; secret: string; timestamp?: number }): Record<string, string> {
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000);
  return {
    "webhook-id": input.id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signStandardWebhook({ id: input.id, timestamp, rawBody: input.rawBody, secret: input.secret }),
  };
}
