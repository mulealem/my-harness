import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { HARNESS_VERSION } from "../config.js";
import { frontdoorContext, type Frontdoor } from "./frontdoor.js";
import { TOOL_DEFINITIONS } from "./schemas.js";
import { verifyStandardWebhook } from "./webhooks.js";

export interface FrontdoorHttpOptions {
  frontdoor: Frontdoor;
  port?: number;
  host?: string;
  /** When set, every POST to /mcp must carry Standard Webhooks headers signed with this secret. */
  secret?: string;
  /** Forwards a world webhook to the live product (path /products/:id/webhook). */
  forwardWebhook?: (productId: string, rawBody: string, headers: Record<string, string>) => Promise<{ status: number; body: string }>;
}

export interface RunningServer {
  port: number;
  url: string;
  close(): Promise<void>;
}

export async function startFrontdoorHttp(opts: FrontdoorHttpOptions): Promise<RunningServer> {
  const host = opts.host ?? "127.0.0.1";
  const server = createServer((req, res) => void route(req, res).catch((error: unknown) => sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })));

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") return sendJson(res, 200, { ok: true, version: HARNESS_VERSION });
    if (url.pathname === "/mcp") return mcp(req, res);
    const webhook = /^\/products\/([^/]+)\/webhook$/.exec(url.pathname);
    if (webhook && req.method === "POST" && opts.forwardWebhook) {
      const raw = (await readBody(req)).toString("utf8");
      const headers: Record<string, string> = {};
      for (const name of ["webhook-id", "webhook-timestamp", "webhook-signature", "content-type"]) {
        const value = req.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      const forwarded = await opts.forwardWebhook(decodeURIComponent(webhook[1]), raw, headers);
      res.writeHead(forwarded.status, { "content-type": "application/json" });
      res.end(forwarded.body);
      return;
    }
    sendJson(res, 404, { error: `no route for ${req.method} ${url.pathname}` });
  }

  async function mcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let raw = "";
    if (req.method === "POST") {
      raw = (await readBody(req)).toString("utf8");
      if (opts.secret) {
        const ok = verifyStandardWebhook({
          id: String(req.headers["webhook-id"] ?? ""),
          timestamp: String(req.headers["webhook-timestamp"] ?? ""),
          signature: String(req.headers["webhook-signature"] ?? ""),
          rawBody: raw,
          secret: opts.secret,
        });
        if (!ok) return sendJson(res, 401, { error: "bad signature" });
      }
    }
    const parsed = raw ? safeParse(raw) : undefined;
    if (raw && parsed === undefined) return sendJson(res, 400, { error: "body is not JSON" });
    const webhookId = typeof req.headers["webhook-id"] === "string" ? req.headers["webhook-id"] : undefined;

    const mcpServer = new Server({ name: "trp-sdk-harness", version: HARNESS_VERSION }, { capabilities: { tools: {} } });
    mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOL_DEFINITIONS.map((tool) => ({ ...tool })) }));
    mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
      try {
        const result = await opts.frontdoor.callTool(request.params.name, request.params.arguments ?? {});
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          structuredContent: result as Record<string, unknown>,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }] };
      }
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void mcpServer.close();
    });
    await mcpServer.connect(transport);
    await frontdoorContext.run({ webhookId }, () => transport.handleRequest(req, res, parsed));
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : (opts.port ?? 0);
  return {
    port,
    url: `http://${host}:${port}/mcp`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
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

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  if (res.headersSent) return;
  const text = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
