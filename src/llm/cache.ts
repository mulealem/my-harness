import { createHash } from "node:crypto";

/**
 * Deterministic key for replay-only LLM caching. Volatile harness context
 * (session/device metadata and the SDK's system-reminder block, which contains
 * a changing gitStatus snapshot) is removed before hashing, while every prompt,
 * tool schema, model setting and conversation message is kept.
 */
const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const WALL_AT_FIELD = /("at"\s*:\s*")[^"]*(")/g;

function normalize(value: unknown): unknown {
  if (typeof value === "string") return value.replace(REMINDER, "<system-reminder />").replace(WALL_AT_FIELD, "$1<time>$2");
  if (Array.isArray(value)) return value.map(normalize);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (key === "metadata") continue;
      out[key] = normalize(inner);
    }
    return out;
  }
  return value;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

export function requestCacheKey(body: Record<string, unknown>): string {
  return createHash("sha256").update(stableStringify(normalize(body))).digest("hex");
}
