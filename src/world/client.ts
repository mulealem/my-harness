import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

/** A refusal by the client's world (a bad request, unknown ticket, invalid args): not retried. */
export class WorldError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "WorldError";
  }
}

/** The world is briefly unavailable (503): the call is retried. */
export class WorldUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorldUnavailable";
  }
}

/**
 * Opens one world answer generically. Sim Hours wraps answers as
 * {ok, data: {status, replayed, response, tool}, error, grade}: ok:false or an
 * error is a refusal; status "unavailable" (or a 5xx in the response) is
 * temporary; anything else is data.response. The mock world answers directly.
 * The unwrap is field-name agnostic: a new tool's response passes through as it is.
 */
export function unwrapWorldAnswer(raw: unknown): unknown {
  let value = raw;
  for (let depth = 0; depth < 6; depth++) {
    if (value === null || typeof value !== "object") return value;
    const record = value as Record<string, unknown>;
    if (typeof record.ok === "boolean" && ("data" in record || "error" in record)) {
      if (!record.ok || record.error) throw refusal(record.error);
      value = record.data;
      continue;
    }
    if (typeof record.status === "string" && "response" in record && ("replayed" in record || "tool" in record)) {
      const response = record.response;
      const httpStatus = response !== null && typeof response === "object" ? Number((response as { status?: unknown }).status) : NaN;
      if (record.status === "unavailable" || (Number.isFinite(httpStatus) && httpStatus >= 500)) {
        const detail = response !== null && typeof response === "object" ? ((response as { error?: string }).error ?? String(httpStatus)) : "unavailable";
        throw new WorldUnavailable(`the world is unavailable (${detail})`);
      }
      if (record.status !== "ok") throw refusal(response ?? record.status);
      value = response;
      continue;
    }
    return value;
  }
  return value;
}

export function isTransientWorldError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (/unauthenticated|token is expired|revoked or invalid|invalid_token/i.test(message)) return false;
  if (error instanceof WorldError) {
    const code = error.code.toLowerCase();
    if (/^(service_unavailable|unavailable|world_unavailable|temporarily_unavailable|internal|internal_error|server_error|timeout|timed_out|bad_gateway|gateway_timeout|overloaded|econnreset|etimedout|econnrefused|epipe)$/.test(code)) return true;
    if (/^\d{3}$/.test(code) && Number(code) >= 500) return true;
    if (code !== "tool_error") return false;
  }
  return /5\d\d|unavailable|timed?\s*out|temporar|overload|try again|retry shortly|fetch failed|econn|socket hang up/i.test(message);
}

function refusal(error: unknown): WorldError {
  if (typeof error === "string") return new WorldError(error, error);
  if (error !== null && typeof error === "object") {
    const e = error as { code?: unknown; error?: unknown; message?: unknown };
    const inner = e.error !== null && typeof e.error === "object" ? (e.error as { code?: unknown; message?: unknown }) : undefined;
    const text = typeof e.error === "string" ? e.error : undefined;
    const code = String(inner?.code ?? e.code ?? text ?? "world_error");
    const message = String(inner?.message ?? e.message ?? text ?? JSON.stringify(error));
    return new WorldError(code, message);
  }
  return new WorldError("world_error", String(error ?? "the world refused"));
}

export interface WorldView {
  client: string;
  brief: string;
  virtualNow: string;
  phase?: string;
  people: { id: string; name: string; role: string }[];
  raw: unknown;
}

export class WorldClient {
  private client: Client | undefined;
  private connecting: Promise<Client> | undefined;

  constructor(
    private readonly opts: {
      url: string;
      token: string;
      retries?: number;
      timeoutMs?: number;
      /** Optional capture callback: every call and its result/error (no retry attempts). */
      log?: (record: Record<string, unknown>) => void | Promise<void>;
    },
  ) {}

  async callTool<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
    const retries = this.opts.retries ?? 4;
    const started = Date.now();
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const client = await this.session();
        const result = (await client.callTool({ name, arguments: args }, undefined, { timeout: this.opts.timeoutMs ?? 30_000 })) as {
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
          if (parsed !== null && typeof parsed === "object" && "error" in (parsed as object)) throw refusal(parsed);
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
        const value = unwrapWorldAnswer(raw) as T;
        await this.opts.log?.({ tool: name, args, ok: true, result: value, ms: Date.now() - started });
        return value;
      } catch (error) {
        if (error instanceof WorldError && !isTransientWorldError(error)) throw error;
        lastError = error;
        this.client = undefined;
        if (attempt === retries) break;
        await new Promise((resolve) => setTimeout(resolve, Math.min(250 * 2 ** attempt, 3_000)));
      }
    }
    const error = lastError instanceof Error ? lastError : new Error(String(lastError));
    await this.opts.log?.({
      tool: name,
      args,
      ok: false,
      error: { code: (error as { code?: unknown }).code ?? "error", message: error.message },
      ms: Date.now() - started,
    });
    throw error;
  }

  async listTools(): Promise<Tool[]> {
    const client = await this.session();
    const tools: Tool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const listed = await client.listTools(cursor ? { cursor } : undefined);
      tools.push(...listed.tools);
      if (!listed.nextCursor) break;
      cursor = listed.nextCursor;
    }
    await this.opts.log?.({ tool: "__list_tools", args: {}, ok: true, result: tools });
    return tools;
  }

  async view(): Promise<WorldView> {
    const raw = await this.callTool<Record<string, any>>("view", {});
    const scenario = raw.scenario ?? {};
    const personas = Array.isArray(raw.personas) ? raw.personas : Array.isArray(raw.people) ? raw.people : [];
    const people = personas.map((person: Record<string, unknown>) => ({
      id: String(person.id ?? person.persona_id ?? ""),
      name: String(person.display_name ?? person.name ?? person.id ?? ""),
      role: String(person.role ?? ""),
    }));
    const run = raw.run ?? {};
    const phase = run.phase && typeof run.phase === "object" ? (run.phase.title ?? run.phase.id) : run.phase;
    return {
      client: String(scenario.title ?? raw.client ?? "the client"),
      brief: String(scenario.instruction_md ?? raw.brief ?? ""),
      virtualNow: String(run.clock_origin ?? run.clock ?? raw.virtual_now ?? ""),
      ...(typeof phase === "string" ? { phase } : {}),
      people,
      raw,
    };
  }

  async askPerson(personaId: string, question: string): Promise<{ answer: string }> {
    const raw = await this.callTool<Record<string, unknown> | string>("ask_person", { persona_id: personaId, question });
    if (typeof raw === "string") return { answer: raw };
    const answer = raw.reply ?? raw.answer ?? raw.text;
    return { answer: typeof answer === "string" ? answer : JSON.stringify(raw) };
  }

  async markBuildComplete(orderId: string, release: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.callTool<Record<string, unknown>>("mark_build_complete", { order_id: orderId, release });
  }

  /** Only order_id, version, commit_sha and endpoints are sent: the real world refuses any other field. */
  async reportChangeLive(orderId: string, version: string, extra: { commit_sha?: string; endpoints?: Record<string, string> } = {}): Promise<Record<string, unknown>> {
    return this.callTool<Record<string, unknown>>("report_change_live", { order_id: orderId, version, ...extra });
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
      const client = new Client({ name: "trp-sdk-harness", version: "0.1.0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(this.opts.url), { requestInit: { headers: { Authorization: `Bearer ${this.opts.token}` } } }),
        { timeout: this.opts.timeoutMs ?? 30_000 },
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
