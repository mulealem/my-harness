import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { requestCacheKey } from "./cache.js";

/**
 * The harness's single-model LLM gateway.
 *
 * It speaks the Anthropic Messages API to agents (the Claude Agent SDK, our own
 * role calls, the product intent proxy) and forwards every request to DeepSeek's
 * Anthropic-compatible endpoint with one model only: deepseek-flash. The real
 * API key lives here, on the host, and is never given to a container. Every
 * request is logged (model asked for, model sent, usage, latency); a budget and
 * kill file are checked here so no caller can spend past the run.
 */
export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface GatewayOptions {
  apiKey: string;
  /** Upstream Anthropic-compatible base URL (default: DeepSeek). */
  baseUrl?: string;
  /** The one model every request is sent as. */
  model?: string;
  /** When set, callers must present this bearer token / x-api-key (a per-run nonce for containers). */
  authToken?: string;
  logPath?: string;
  /** When set, every /v1/messages request and response body is captured here (one JSON line per call). */
  capturePath?: string;
  /** Replay/local development only: cache successful model responses by normalized request (never set on graded runs). */
  cacheDir?: string;
  /** Most the run may spend, in USD (flash prices). */
  budgetUsd?: number;
  killFile?: string;
  /** Called after each completed call (usage accounting). */
  onCall?: (record: GatewayCall) => void;
}

export interface GatewayCall {
  at: string;
  path: string;
  askedModel: string;
  model: string;
  status: number;
  stream: boolean;
  usage: Usage;
  costUsd: number;
  latencyMs: number;
  cached?: boolean;
  error?: string;
}

interface CacheEntry {
  status: 200;
  stream: boolean;
  response: string;
  usage: Usage;
}

/** Flash prices per million tokens, as the harness catalogued them. */
const PRICES = { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0.15 };

export function costUsd(usage: Usage): number {
  return (
    (usage.input * PRICES.input + usage.output * PRICES.output + usage.cacheRead * PRICES.cacheRead + usage.cacheWrite * PRICES.cacheWrite) /
    1_000_000
  );
}

/** Reads KEY=value lines from a .env-style file without exporting them anywhere. */
export async function readSecrets(path: string): Promise<Record<string, string>> {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(path, "utf8").catch(() => "");
  const out: Record<string, string> = {};
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[match[1]] = value;
  }
  return out;
}

export class LlmGateway {
  private server: ReturnType<typeof createServer> | undefined;
  readonly calls: GatewayCall[] = [];
  private spentUsd = 0;

  constructor(private readonly opts: GatewayOptions) {}

  get url(): string {
    const address = this.server?.address();
    if (!address || typeof address === "string") throw new Error("gateway is not listening");
    return `http://127.0.0.1:${address.port}`;
  }

  get spent(): number {
    return this.spentUsd;
  }

  async start(port = 0, host = "127.0.0.1"): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(port, host, () => resolve());
    });
    return this;
  }

  async close(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = undefined;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && path === "/health") return this.json(res, 200, { ok: true });
    if (req.method === "GET" && path === "/v1/models") {
      return this.json(res, 200, {
        data: [{ id: this.model, type: "model", display_name: "DeepSeek Flash" }],
        has_more: false,
        first_id: this.model,
        last_id: this.model,
      });
    }
    if (req.method !== "POST" || (path !== "/v1/messages" && !path.startsWith("/v1/messages/"))) {
      return this.json(res, 404, { type: "error", error: { type: "not_found_error", message: `no route for ${req.method} ${path}` } });
    }
    const auth = String(req.headers.authorization ?? "");
    const key = String(req.headers["x-api-key"] ?? "");
    if (this.opts.authToken && auth !== `Bearer ${this.opts.authToken}` && key !== this.opts.authToken) {
      return this.json(res, 401, { type: "error", error: { type: "authentication_error", message: "bad gateway token" } });
    }
    if (this.opts.killFile) {
      const killed = await import("node:fs/promises").then((fs) => fs.stat(this.opts.killFile!).then(() => true, () => false));
      if (killed) return this.json(res, 503, { type: "error", error: { type: "overloaded_error", message: "the run was stopped (kill file)" } });
    }
    const bodyText = await readBody(req);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(bodyText) as Record<string, unknown>;
    } catch {
      return this.json(res, 400, { type: "error", error: { type: "invalid_request_error", message: "body is not JSON" } });
    }
    if (path === "/v1/messages/count_tokens") {
      // The CLI estimates before a call; it gets no network round trip.
      const input = Math.ceil((bodyText.length + JSON.stringify(body.messages ?? []).length) / 6);
      return this.json(res, 200, { input_tokens: input });
    }

    const capturedRequest = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
    const askedModel = String(body.model ?? "");
    const stream = body.stream === true;
    body.model = this.model;
    // DeepSeek's Anthropic endpoint does not take Claude Code's beta headers or thinking switches; remove
    // fields that are only meaningful to Anthropic's own API when a prototype model arrives unchanged.
    delete body.thinking;
    delete body.output_config;

    const cacheKey = this.opts.cacheDir ? requestCacheKey(body) : undefined;
    const cached = cacheKey ? await this.readCache(cacheKey) : undefined;
    if (cached && cacheKey) {
      const call: GatewayCall = {
        at: new Date().toISOString(),
        path,
        askedModel,
        model: this.model,
        status: cached.status,
        stream,
        usage: cached.usage,
        costUsd: 0,
        latencyMs: 0,
        cached: true,
      };
      if (stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.end(cached.response);
      } else {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(cached.response);
      }
      this.calls.push(call);
      if (this.opts.logPath) {
        await mkdir(dirname(this.opts.logPath), { recursive: true });
        await appendFile(this.opts.logPath, `${JSON.stringify(call)}\n`);
      }
      if (this.opts.capturePath) {
        await mkdir(dirname(this.opts.capturePath), { recursive: true });
        await appendFile(this.opts.capturePath, `${JSON.stringify({ ...call, request: capturedRequest, response: cached.response })}\n`);
      }
      this.opts.onCall?.(call);
      return;
    }

    const estimate = this.estimate(bodyText, Number(body.max_tokens ?? 8_192));
    if (this.opts.budgetUsd !== undefined && this.spentUsd + estimate > this.opts.budgetUsd) {
      return this.json(res, 429, {
        type: "error",
        error: { type: "rate_limit_error", message: `budget: a call could cost up to $${estimate.toFixed(4)} and $${this.spentUsd.toFixed(4)} of $${this.opts.budgetUsd.toFixed(2)} is spent` },
      });
    }

    const started = Date.now();
    let status = 502;
    let usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let error: string | undefined;
    let capturedResponse = "";
    let capturedTruncated = false;
    const captureChunk = (text: string) => {
      if (capturedResponse.length >= 4 * 1024 * 1024) {
        capturedTruncated = true;
        return;
      }
      const next = capturedResponse + text;
      if (next.length > 4 * 1024 * 1024) capturedTruncated = true;
      capturedResponse = next.slice(0, 4 * 1024 * 1024);
    };
    try {
      const response = await fetch(`${this.opts.baseUrl ?? "https://api.deepseek.com/anthropic"}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": this.opts.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(body),
      });
      status = response.status;
      if (!response.ok) {
        const text = await response.text();
        error = text.slice(0, 600);
        captureChunk(text);
        this.json(res, status, safeJson(text, { type: "error", error: { type: "api_error", message: error } }));
      } else if (stream && response.body) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let tail = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          res.write(chunk);
          const text = decoder.decode(chunk, { stream: true });
          captureChunk(text);
          const parsed = parseSseUsage(tail + text, usage);
          usage = parsed.usage;
          tail = parsed.tail;
        }
        if (cacheKey && status === 200 && !capturedTruncated && capturedResponse !== "") {
          await this.writeCache(cacheKey, { status: 200, stream, response: capturedResponse, usage });
        }
        res.end();
      } else {
        const text = await response.text();
        captureChunk(text);
        const parsed = safeJson(text, undefined) as { usage?: RawUsage } | undefined;
        if (parsed?.usage) usage = normaliseUsage(parsed.usage);
        if (cacheKey && status === 200 && !capturedTruncated && capturedResponse !== "") {
          await this.writeCache(cacheKey, { status: 200, stream, response: capturedResponse, usage });
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(text);
      }
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
      if (!res.headersSent) this.json(res, 502, { type: "error", error: { type: "api_error", message: error } });
      else res.end();
    }
    const call: GatewayCall = {
      at: new Date().toISOString(),
      path,
      askedModel,
      model: this.model,
      status,
      stream,
      usage,
      costUsd: costUsd(usage),
      latencyMs: Date.now() - started,
      ...(error ? { error } : {}),
    };
    this.spentUsd += call.costUsd;
    this.calls.push(call);
    if (this.opts.logPath) {
      await mkdir(dirname(this.opts.logPath), { recursive: true });
      await appendFile(this.opts.logPath, `${JSON.stringify(call)}\n`);
    }
    if (this.opts.capturePath) {
      await mkdir(dirname(this.opts.capturePath), { recursive: true });
      await appendFile(this.opts.capturePath, `${JSON.stringify({ ...call, request: capturedRequest, response: capturedResponse })}\n`);
    }
    this.opts.onCall?.(call);
  }

  get model(): string {
    return this.opts.model ?? "deepseek-flash";
  }

  private cacheFile(key: string): string | undefined {
    return this.opts.cacheDir ? join(this.opts.cacheDir, `${key}.json`) : undefined;
  }

  private async readCache(key: string): Promise<CacheEntry | undefined> {
    const file = this.cacheFile(key);
    if (!file) return undefined;
    try {
      const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<CacheEntry>;
      if (parsed.status !== 200 || typeof parsed.response !== "string" || parsed.response === "") return undefined;
      return {
        status: 200,
        stream: parsed.stream === true,
        response: parsed.response,
        usage: parsed.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      };
    } catch {
      return undefined;
    }
  }

  private async writeCache(key: string, entry: CacheEntry): Promise<void> {
    const file = this.cacheFile(key);
    if (!file || !this.opts.cacheDir) return;
    try {
      await mkdir(this.opts.cacheDir, { recursive: true });
      const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      await writeFile(temp, JSON.stringify(entry));
      await rename(temp, file);
    } catch {
      // A cache miss on the next call is harmless; never fail the serving path.
    }
  }

  private estimate(bodyText: string, maxTokens: number): number {
    return costUsd({ input: Math.ceil(bodyText.length / 3), output: maxTokens, cacheRead: 0, cacheWrite: 0 });
  }

  private json(res: ServerResponse, status: number, value: unknown): void {
    if (res.headersSent) return;
    const text = JSON.stringify(value);
    res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
    res.end(text);
  }
}

interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

function normaliseUsage(raw: RawUsage): Usage {
  return {
    input: raw.input_tokens ?? 0,
    output: raw.output_tokens ?? 0,
    cacheRead: raw.cache_read_input_tokens ?? 0,
    cacheWrite: raw.cache_creation_input_tokens ?? 0,
  };
}

/** Reads SSE text as it streams, taking usage from message_start and message_delta. */
function parseSseUsage(text: string, usage: Usage): { usage: Usage; tail: string } {
  const lines = text.split("\n");
  const tail = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.startsWith("data:")) continue;
    try {
      const event = JSON.parse(line.slice(5).trim()) as {
        type?: string;
        message?: { usage?: RawUsage };
        usage?: RawUsage;
      };
      if (event.type === "message_start" && event.message?.usage) {
        const start = normaliseUsage(event.message.usage);
        usage = { ...usage, input: start.input, cacheRead: start.cacheRead, cacheWrite: start.cacheWrite, output: Math.max(usage.output, start.output) };
      } else if (event.type === "message_delta" && event.usage) {
        usage = { ...usage, output: Math.max(usage.output, event.usage.output_tokens ?? 0) };
      }
    } catch {
      // Not a JSON event line.
    }
  }
  return { usage, tail };
}

function safeJson(text: string, fallback: unknown): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return fallback;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 32 * 1024 * 1024) {
        reject(new Error("request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
