import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { HandleRequest, verifyWebhookSignature, type WebhookEnvelope } from "./contract.js";
import { handleDelivery, handleWebhook } from "./flow.js";
import { IntentReader } from "./intent.js";
import { Journal } from "./journal.js";
import { World } from "./world.js";

/**
 * App Contract v1 on Node's http server:
 *   GET  /health    { ok, version }
 *   POST /handle    { request_id, kind, virtual_now, payload } -> HandleResponse
 *   POST /webhook   Standard Webhooks signed event -> 202 at once
 * On SIGTERM the server stops taking requests, lets in-flight ones finish, and exits.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(JSON.stringify({ event: "config_missing", name }));
    process.exit(2);
  }
  return value;
}

const config = {
  host: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 4500),
  version: process.env.APP_VERSION ?? "0.0.0",
  worldUrl: required("WORLD_URL"),
  appToken: required("APP_TOKEN"),
  webhookSecret: process.env.WEBHOOK_SECRET ?? "",
  dataDir: process.env.DATA_DIR ?? "./data",
  intentUrl: process.env.INTENT_URL,
};

const deps = {
  journal: new Journal(config.dataDir),
  world: new World({ url: config.worldUrl, token: config.appToken }),
  intent: new IntentReader({ url: config.intentUrl, token: config.appToken }),
  version: config.version,
};
let inFlight = 0;

const server = createServer((req, res) => {
  inFlight++;
  void route(req, res).finally(() => {
    inFlight--;
  });
});

server.listen(config.port, config.host, () => {
  console.log(JSON.stringify({ event: "app_listening", port: config.port, version: config.version }));
});

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true, version: config.version });
    if (req.method === "POST" && req.url === "/handle") {
      const request = HandleRequest.parse(JSON.parse((await body(req)).toString("utf8")));
      try {
        return send(res, 200, await handleDelivery(request, deps));
      } catch (error) {
        console.error(JSON.stringify({ event: "app_handle_error", error: String(error) }));
        const fallback = {
          request_id: request.request_id,
          status: "handled",
          served_by_version: config.version,
          summary: "Internal error; no routine action was completed and the request is left for a person.",
        };
        await deps.journal.write("request", request.request_id, fallback).catch(() => undefined);
        return send(res, 200, fallback);
      }
    }
    if (req.method === "POST" && req.url === "/webhook") return webhook(req, res);
    send(res, 404, { error: `no route for ${req.method} ${req.url}` });
  } catch (error) {
    console.error(JSON.stringify({ event: "app_error", error: String(error) }));
    if (!res.headersSent) send(res, 500, { error: "internal error" });
    else res.end();
  }
}

async function webhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const raw = (await body(req)).toString("utf8");
  if (config.webhookSecret) {
    const valid = verifyWebhookSignature({
      id: String(req.headers["webhook-id"] ?? ""),
      timestamp: String(req.headers["webhook-timestamp"] ?? ""),
      signature: String(req.headers["webhook-signature"] ?? ""),
      rawBody: raw,
      secret: config.webhookSecret,
    });
    if (!valid) return send(res, 401, { error: "bad signature" });
  }
  send(res, 202, { accepted: true });
  try {
    await handleWebhook(JSON.parse(raw) as WebhookEnvelope, deps);
  } catch (error) {
    console.error(JSON.stringify({ event: "app_webhook_error", error: String(error) }));
  }
}

function body(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) return;
  const text = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    server.close();
    const deadline = setTimeout(() => process.exit(0), 100_000);
    deadline.unref();
    const check = setInterval(() => {
      if (inFlight === 0) {
        clearInterval(check);
        process.exit(0);
      }
    }, 50);
    check.unref();
  });
}

// If the harness goes, the version goes with it rather than serving on an unread port.
const parent = process.ppid;
setInterval(() => {
  if (process.ppid !== parent) process.exit(0);
}, 1_000).unref();
