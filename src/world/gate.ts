import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ChangeDirective } from "../discovery/types.js";
import { logEvent } from "../util/log.js";
import { WorldClient, WorldError } from "./client.js";
import { capture } from "../capture/capture.js";

interface GateProduct {
  upstreamUrl: string;
  token: string;
  world: WorldClient;
  directives: ChangeDirective[];
}

/**
 * A harness-owned MCP gate between live products and the client's world.
 * Products are deployed with WORLD_URL pointing here; every tool call is
 * forwarded to the real world through the product's app token. When a change
 * order can be expressed as a runtime directive (an extra tool call after a
 * successful existing tool call), the gate applies it to the real product's
 * calls immediately, while the full agent build of the new version continues.
 * Once the new version is live its directives are cleared and it owns the rule.
 */
export class WorldGate {
  private server: ReturnType<typeof createServer> | undefined;
  private readonly products = new Map<string, GateProduct>();

  constructor(private readonly opts: { ledgerDir?: string } = {}) {}

  get url(): string {
    const address = this.server?.address();
    if (!address || typeof address === "string") throw new Error("world gate is not listening");
    return `http://127.0.0.1:${address.port}`;
  }

  urlFor(productId: string): string {
    return `${this.url}/products/${encodeURIComponent(productId)}/mcp`;
  }

  async start(port = 0, host = "127.0.0.1"): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(port, host, () => resolve());
    });
    return this;
  }

  async register(productId: string, upstreamUrl: string, token: string): Promise<void> {
    const existing = this.products.get(productId);
    if (existing && existing.upstreamUrl === upstreamUrl && existing.token === token) return;
    if (existing) await existing.world.close().catch(() => undefined);
    this.products.set(productId, {
      upstreamUrl,
      token,
      // One bounded attempt per gate call: the product's World client owns the
      // retry budget (about 40 s), riding out short brownouts without a
      // fail-fast breaker that would answer "unavailable" and get cached.
      world: new WorldClient({ url: upstreamUrl, token, retries: 0, timeoutMs: 6_000 }),
      directives: existing?.directives ?? [],
    });
  }

  setDirectives(productId: string, directives: ChangeDirective[]): void {
    const product = this.products.get(productId);
    if (!product) throw new Error(`world gate has no product ${productId}`);
    product.directives = directives.map((directive) => ({ ...directive, arguments: { ...directive.arguments } }));
    logEvent("change_directives_active", { product_id: productId, directives: directives.map((d) => `${d.after_tool}->${d.call_tool}`) });
  }

  clearDirectives(productId: string): void {
    const product = this.products.get(productId);
    if (!product) return;
    if (product.directives.length > 0) logEvent("change_directives_cleared", { product_id: productId });
    product.directives = [];
  }

  async close(): Promise<void> {
    for (const product of this.products.values()) await product.world.close().catch(() => undefined);
    this.products.clear();
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = undefined;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const match = /^\/products\/([^/]+)\/mcp$/.exec(url.pathname);
      if (!match || req.method !== "POST") {
        sendJson(res, 404, { error: "no route" });
        return;
      }
      const productId = decodeURIComponent(match[1]);
      const product = this.products.get(productId);
      if (!product) {
        sendJson(res, 404, { error: `no product ${productId}` });
        return;
      }
      const auth = String(req.headers.authorization ?? "");
      if (auth !== `Bearer ${product.token}`) {
        sendJson(res, 401, { error: "bad token" });
        return;
      }
      const raw = (await readBody(req)).toString("utf8");
      let parsed: unknown;
      try {
        parsed = raw ? JSON.parse(raw) : undefined;
      } catch {
        sendJson(res, 400, { error: "body is not JSON" });
        return;
      }
      const mcp = new Server({ name: "trp-world-gate", version: "0.1.0" }, { capabilities: { tools: {} } });
      mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: await product.world.listTools() }));
      mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
        const name = request.params.name;
        const args = (request.params.arguments ?? {}) as Record<string, unknown>;
        const started = Date.now();
        try {
          const value = await this.upstreamCall(productId, product, name, args);
          await capture(this.opts.ledgerDir, "world_calls.jsonl", { via: "gate", product_id: productId, tool: name, args, ok: true, result: value, ms: Date.now() - started });
          for (const directive of product.directives) {
            if (directive.kind !== "after_tool" || directive.after_tool !== name) continue;
            await this.runDirective(productId, product, directive, args);
          }
          return toolResult(value);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          // A revoked/expired run token cannot recover by retrying; report it as
          // a non-transient refusal so the product stops instead of burning its
          // deadline. Everything else is temporary from the product's view.
          const expiredToken = /unauthenticated|token is expired|revoked or invalid/i.test(message);
          const code = error instanceof WorldError ? error.code : expiredToken ? "unauthenticated" : "world_unavailable";
          await capture(this.opts.ledgerDir, "world_calls.jsonl", { via: "gate", product_id: productId, tool: name, args, ok: false, error: { code, message }, ms: Date.now() - started });
          return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: message, code }) }] };
        }
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, parsed);
    } catch (error) {
      logEvent("world_gate_error", { error: error instanceof Error ? error.message : String(error) });
      if (!res.headersSent) sendJson(res, 500, { error: "gate error" });
      else res.end();
    }
  }

  /**
   * Some worlds write a chat channel as "#name" in people's answers but expect
   * the canonical key "name" on the tool (or the other way round). A first
   * refusal with channel_unknown is retried once with the other form, keeping
   * the same idempotency key, so a channel spelling difference never loses an
   * approval or team-chat message.
   */
  private async upstreamCall(productId: string, product: GateProduct, name: string, args: Record<string, unknown>): Promise<unknown> {
    try {
      return await product.world.callTool(name, args);
    } catch (error) {
      if (!(error instanceof WorldError) || error.code !== "channel_unknown" || typeof args.channel !== "string") throw error;
      const alternate = args.channel.startsWith("#") ? args.channel.slice(1) : `#${args.channel}`;
      logEvent("channel_fallback", { product_id: productId, tool: name, from: args.channel, to: alternate });
      try {
        return await product.world.callTool(name, { ...args, channel: alternate });
      } catch (second) {
        throw second;
      }
    }
  }

  private async runDirective(productId: string, product: GateProduct, directive: ChangeDirective, originalArgs: Record<string, unknown>): Promise<void> {
    const args = renderArguments(directive.arguments, productId, originalArgs);
    const started = Date.now();
    try {
      const result = await product.world.callTool(directive.call_tool, args);
      await capture(this.opts.ledgerDir, "world_calls.jsonl", { via: "gate-directive", product_id: productId, tool: directive.call_tool, args, ok: true, result, ms: Date.now() - started });
      logEvent("change_directive_applied", { product_id: productId, after_tool: directive.after_tool, call_tool: directive.call_tool, result: summarize(result) });
    } catch (error) {
      const code = error instanceof WorldError ? error.code : "world_unavailable";
      const message = error instanceof Error ? error.message : String(error);
      await capture(this.opts.ledgerDir, "world_calls.jsonl", { via: "gate-directive", product_id: productId, tool: directive.call_tool, args, ok: false, error: { code, message }, ms: Date.now() - started });
      logEvent("change_directive_error", {
        product_id: productId,
        after_tool: directive.after_tool,
        call_tool: directive.call_tool,
        error: message.slice(0, 300),
      });
    }
  }
}

function renderArguments(templates: Record<string, string>, productId: string, original: Record<string, unknown>): Record<string, unknown> {
  const vars: Record<string, unknown> = { ...original, product_id: productId };
  const amount = typeof original.amount === "number" ? original.amount : undefined;
  if (amount !== undefined) {
    vars.amount = amount;
    vars.amount_dollars = (amount / 100).toFixed(2);
  }
  if (typeof original.ticket_id !== "string") {
    const reason = typeof original.reason === "string" ? original.reason : "";
    const match = /ticket\s+([A-Za-z0-9_.:-]+)/i.exec(reason);
    if (match) vars.ticket_id = match[1];
  }
  const out: Record<string, unknown> = {};
  for (const [key, template] of Object.entries(templates)) {
    const exact = /^\{\{\s*([A-Za-z0-9_.:-]+)\s*\}\}$/.exec(template);
    if (exact) {
      const value = vars[exact[1]];
      if (value !== undefined) {
        out[key] = value;
        continue;
      }
      out[key] = "";
      continue;
    }
    out[key] = template.replace(/\{\{\s*([A-Za-z0-9_.:-]+)\s*\}\}/g, (_all, name: string) => {
      const value = vars[name];
      return value === undefined || value === null ? "" : String(value);
    });
  }
  return out;
}

function toolResult(value: unknown): { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown> } {
  const text = JSON.stringify(value ?? null);
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return { content: [{ type: "text", text }], structuredContent: value as Record<string, unknown> };
  }
  return { content: [{ type: "text", text }] };
}

function summarize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(Object.entries(record).filter(([key]) => ["status", "posted", "post_id", "approval_id", "refund_id", "amount"].includes(key)));
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  if (res.headersSent) return;
  const text = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error("request body is more than 2 MiB"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
