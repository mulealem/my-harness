import { join } from "node:path";
import { appendJsonl } from "../util/fs.js";

/** Writes one capture record into the run's ledger; never throws into the caller. */
export async function capture(ledgerDir: string | undefined, file: string, record: Record<string, unknown>): Promise<void> {
  if (!ledgerDir) return;
  try {
    await appendJsonl(join(ledgerDir, file), { at: new Date().toISOString(), ...(redact(record) as Record<string, unknown>) });
  } catch {
    // capture must never break a run
  }
}

const SENSITIVE_KEY = /^(?:authorization|x-api-key|apiKey|RELAY_KEY|DEEPSEEK_API_KEY|.*_token|.*_secret)$/i;

function redact(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/(swanrun\.v1|swanpat|swanrelay|swanrun)[A-Za-z0-9._-]*/g, "<redacted>")
      .replace(/whsec_[A-Za-z0-9+/=_-]+/g, "<redacted>");
  }
  if (Array.isArray(value)) return value.map(redact);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) ? "<redacted>" : redact(inner);
    }
    return out;
  }
  return value;
}

/** A WorldClient logger that appends every call/response to the run's world_calls.jsonl. */
export function worldLogger(ledgerDir: string | undefined, via = "harness"): ((record: Record<string, unknown>) => Promise<void>) | undefined {
  if (!ledgerDir) return undefined;
  return (record) => capture(ledgerDir, "world_calls.jsonl", { via, ...record });
}
