import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/** A refusal by the client's world: its own code and message. Not retried. */
export class WorldError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "WorldError";
  }
}

/**
 * Opens a world answer generically: Sim Hours wraps answers as
 * {ok, data:{status, replayed, response, tool}, error, grade}; a refusal is
 * thrown as WorldError, an unavailable answer as a plain error so it is
 * retried, and the tool's own result is returned. A direct answer (the mock
 * world) passes through unchanged. No tool or field names are assumed.
 */
export function unwrapWorldAnswer(raw: unknown): unknown {
  let value = raw;
  for (let depth = 0; depth < 6; depth++) {
    if (value === null || typeof value !== "object") return value;
    const record = value as Record<string, unknown>;
    if (typeof record.ok === "boolean" && ("data" in record || "error" in record)) {
      if (!record.ok || record.error) {
        const e = record.error as { code?: unknown; error?: unknown; message?: unknown } | string | null;
        if (typeof e === "string") throw new WorldError(e, e);
        throw new WorldError(String(e?.code ?? e?.error ?? "world_error"), String(e?.message ?? e?.error ?? JSON.stringify(e ?? "the world refused")));
      }
      value = record.data;
      continue;
    }
    if (typeof record.status === "string" && "response" in record && ("replayed" in record || "tool" in record)) {
      const response = record.response;
      const httpStatus = response !== null && typeof response === "object" ? Number((response as { status?: unknown }).status) : NaN;
      if (record.status === "unavailable" || (Number.isFinite(httpStatus) && httpStatus >= 500)) {
        const detail = response !== null && typeof response === "object" ? ((response as { error?: string }).error ?? String(httpStatus)) : "unavailable";
        throw new Error(`the world is unavailable (${detail})`);
      }
      if (record.status !== "ok") {
        const e = response as { code?: unknown; error?: unknown; message?: unknown } | null;
        throw new WorldError(String(e?.code ?? e?.error ?? record.status), String(e?.message ?? e?.error ?? `the world answered ${record.status}`));
      }
      value = response;
      continue;
    }
    return value;
  }
  return value;
}

/**
 * The client's systems over MCP with the app token. One client for every
 * call; transient failures retried with backoff (every changing call carries
 * an idempotency_key from the caller, so a repeat is safe).
 */

/**
 * Merges a top-level tool answer with a nested domain object it wraps
 * (for example {ticket: {id, order_id, text}, text: "..."}), so fields one
 * level deeper are not seen as missing. Lists of records can be normalized
 * one item at a time.
 */
export function unwrapRecord(raw: unknown, nestedKeys: string[] = ["ticket", "order", "payment", "item", "loan", "member", "customer", "record"]): Record<string, unknown> | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const top = raw as Record<string, unknown>;
  const out: Record<string, unknown> = { ...top };
  for (const key of nestedKeys) {
    const nested = top[key];
    if (nested !== null && typeof nested === "object" && !Array.isArray(nested)) {
      for (const [field, value] of Object.entries(nested as Record<string, unknown>)) {
        const current = out[field];
        const topBlank = current === undefined || current === null || current === "";
        if (topBlank && value !== undefined && value !== null && value !== "") out[field] = value;
      }
    }
  }
  return out;
}

/** Tolerant readers for tool records: an absent optional field uses a safe default instead of throwing. */
export function readString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
}

export function readBoolean(record: Record<string, unknown>, keys: string[], fallback = false): boolean {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
    if (value === 1 || value === "true" || value === "yes") return true;
    if (value === 0 || value === "false" || value === "no") return false;
  }
  return fallback;
}

export function readInteger(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isInteger(value)) return value;
    if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  }
  return undefined;
}

export function isTransientWorldError(error: unknown): boolean {
  const code = error instanceof WorldError ? error.code : "";
  if (/^(service_unavailable|unavailable|world_unavailable|temporarily_unavailable|internal|internal_error|server_error|timeout|timed_out|bad_gateway|gateway_timeout|overloaded|econnreset|etimedout|econnrefused|epipe)$/i.test(code)) return true;
  if (/^\d{3}$/.test(code) && Number(code) >= 500) return true;
  const message = error instanceof Error ? error.message : String(error);
  if (/unauthenticated|token is expired|revoked or invalid|invalid_token/i.test(message)) return false;
  if (error instanceof WorldError) {
    if (code !== "tool_error") return false;
  }
  return /5\d\d|unavailable|timed?\s*out|temporar|overload|try again|retry shortly|fetch failed|econn|socket hang up/i.test(message);
}

export class World {
  private client: Client | undefined;
  private connecting: Promise<Client> | undefined;

  constructor(private readonly opts: { url: string; token: string; retries?: number; timeoutMs?: number; budgetMs?: number }) {}

  async call<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
    let lastError: unknown;
    const retries = this.opts.retries ?? 12;
    const timeoutMs = this.opts.timeoutMs ?? 7_500;
    const budgetMs = this.opts.budgetMs ?? 42_000;
    const started = Date.now();
    for (let attempt = 0; attempt <= retries; attempt++) {
      const remaining = budgetMs - (Date.now() - started);
      if (attempt > 0 && remaining < 750) break;
      try {
        const client = await this.session();
        const callTimeout = Math.max(750, Math.min(timeoutMs, budgetMs - (Date.now() - started)));
        const result = (await client.callTool({ name, arguments: args }, undefined, { timeout: callTimeout })) as {
          isError?: boolean;
          content?: { type: string; text?: string }[];
          structuredContent?: unknown;
        };
        const text = result.content?.find((block) => block.type === "text")?.text ?? "";
        if (result.isError) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = text;
          }
          if (parsed !== null && typeof parsed === "object" && "error" in (parsed as object)) {
            const e = parsed as { error?: unknown; message?: unknown; code?: unknown };
            throw new WorldError(String(e.code ?? e.error ?? "tool_error"), String(e.message ?? e.error ?? text));
          }
          throw new WorldError("tool_error", text || `the world refused ${name}`);
        }
        let raw: unknown = result.structuredContent;
        if (raw === undefined) {
          try {
            raw = JSON.parse(text);
          } catch {
            raw = text;
          }
        }
        return unwrapWorldAnswer(raw) as T;
      } catch (error) {
        const expired = error instanceof WorldError && /unauthenticated/i.test(error.code);
        if (expired || !isTransientWorldError(error)) throw error;
        lastError = error;
        this.client = undefined;
        if (attempt === retries) break;
        const left = budgetMs - (Date.now() - started);
        if (left < 300) break;
        await new Promise((resolve) => setTimeout(resolve, Math.min(250 * 2 ** Math.min(attempt, 3), 1_500, left)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async close(): Promise<void> {
    if (!this.client) return;
    const client = this.client;
    this.client = undefined;
    await client.close().catch(() => undefined);
  }

  private async session(): Promise<Client> {
    if (this.client) return this.client;
    if (this.connecting) return this.connecting;
    const connecting = (async () => {
      const client = new Client({ name: "app", version: "1" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(this.opts.url), {
          requestInit: { headers: { Authorization: `Bearer ${this.opts.token}` } },
        }),
        { timeout: Math.min(this.opts.timeoutMs ?? 3_000, 5_000) },
      );
      this.client = client;
      return client;
    })();
    this.connecting = connecting;
    try {
      return await connecting;
    } catch (error) {
      this.client = undefined;
      throw error;
    } finally {
      if (this.connecting === connecting) this.connecting = undefined;
    }
  }
}
