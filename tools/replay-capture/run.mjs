/**
 * Replays one captured Sim Hours run locally against a fresh harness home.
 *
 * Usage:
 *   CAPTURE_HOME=/root/trp_generic/run/relay-final-... node tools/replay-capture/run.mjs
 *
 * It reads the capture files written by the harness worker:
 *   ledger/simhours_items.jsonl  raw relay items (submit_order, deliver, webhook, ...)
 *   ledger/world_calls.jsonl     every harness/product world MCP call and response
 *   ledger/delivery_payloads.jsonl  (kept in the original home for inspection)
 *   ledger/llm_messages.jsonl       (kept in the original home for inspection)
 *
 * A small mock world serves the captured world answers; the new harness runs
 * its real pipeline and product against it, replaying the captured order and
 * deliveries in order. No Sim Hours endpoint or attempt is used. New
 * questions/tools that were never captured get a best-effort answer.
 *
 * Environment: CAPTURE_HOME (required), REPLAY_HOME, BUDGET_USD (default 10),
 * REPLAY_BUILD_TIMEOUT_MS (default 75 min), REPLAY_DELIVER_TIMEOUT_MS (default 180 s),
 * REPLAY_SETTLE_MS (default 3000).
 */
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const GENERIC = "/root/trp_generic";
const captureHome = process.env.CAPTURE_HOME;
if (!captureHome) {
  console.error("CAPTURE_HOME is required (the run home that has ledger/simhours_items.jsonl and ledger/world_calls.jsonl)");
  process.exit(2);
}
const captureLedger = join(resolve(captureHome), "ledger");
function readJsonl(path) {
  if (!existsSync(path)) return [];
  const out = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // ignore a partial last line
    }
  }
  return out;
}
const capturedInbound = readJsonl(join(captureLedger, "simhours_items.jsonl"))
  .filter((row) => row.direction === "in" && row.item && typeof row.item === "object")
  .map((row) => row.item);
const capturedOutbound = new Map(
  readJsonl(join(captureLedger, "simhours_items.jsonl"))
    .filter((row) => row.direction === "out" && row.reply && typeof row.reply === "object")
    .map((row) => [row.reply.message_id, row.reply]),
);
const worldCalls = readJsonl(join(captureLedger, "world_calls.jsonl"));
if (capturedInbound.length === 0) {
  console.error(`no captured Sim Hours items in ${join(captureLedger, "simhours_items.jsonl")}`);
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const replayHome = process.env.REPLAY_HOME ?? join(GENERIC, "run", `capture-replay-${stamp}`);
mkdirSync(replayHome, { recursive: true });
const log = (event, fields = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
}
const callKey = (tool, args) => `${tool}\u0000${stableJson(args ?? {})}`;

// ---- The captured world, served over MCP ----
const toolList =
  worldCalls.find((call) => call.tool === "__list_tools" && call.ok && Array.isArray(call.result))?.result ??
  [...new Set(worldCalls.map((call) => call.tool).filter((name) => typeof name === "string" && !name.startsWith("__")))].map((name) => ({
    name,
    description: "",
    inputSchema: { type: "object", properties: {}, additionalProperties: true },
  }));

const byKey = new Map();
const byTool = new Map();
for (const call of worldCalls) {
  if (!call || typeof call.tool !== "string" || call.tool === "__list_tools") continue;
  const key = callKey(call.tool, call.args ?? {});
  if (!byKey.has(key)) byKey.set(key, []);
  byKey.get(key).push(call);
  if (!byTool.has(call.tool)) byTool.set(call.tool, []);
  byTool.get(call.tool).push(call);
}
const consumed = new Map();
function words(text) {
  return new Set(String(text ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? []);
}
function overlap(a, b) {
  let n = 0;
  for (const word of a) if (b.has(word)) n++;
  return n;
}
function answerFromCapture(tool, args) {
  const key = callKey(tool, args ?? {});
  const queue = byKey.get(key);
  if (queue && queue.length > 0) {
    const index = Math.min(consumed.get(key) ?? 0, queue.length - 1);
    consumed.set(key, (consumed.get(key) ?? 0) + 1);
    return queue[index];
  }
  // Harness control calls carry values that legitimately change between runs
  // (release webhook_url, commit_sha, fresh tokens), so match them by order id.
  if (["mark_build_complete", "report_change_live"].includes(tool) && typeof args?.order_id === "string") {
    const sameOrder = (byTool.get(tool) ?? []).filter((call) => call.args?.order_id === args.order_id);
    const sameVersion = sameOrder.filter(
      (call) => args.version === undefined || call.args?.version === args.version || call.args?.release?.version === args.version,
    );
    const match = sameVersion[0] ?? sameOrder[0];
    if (match) return match;
  }
  if (tool === "ask_person" && typeof args?.persona_id === "string" && typeof args?.question === "string") {
    const asked = words(args.question);
    let best;
    let bestScore = 0;
    for (const call of byTool.get("ask_person") ?? []) {
      if (call.args?.persona_id !== args.persona_id) continue;
      const score = overlap(asked, words(call.args?.question));
      if (score > bestScore) {
        best = call;
        bestScore = score;
      }
    }
    if (best) return best;
    return { ok: true, result: { answer: "I don't have a recorded answer for that question in this local replay." } };
  }
  const sameTool = byTool.get(tool);
  if (sameTool && sameTool.length > 0 && ["view", "list_tools"].includes(tool)) return sameTool[0];
  return undefined;
}

function toolResultFrom(value) {
  const text = JSON.stringify(value ?? null);
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return { content: [{ type: "text", text }], structuredContent: value };
  }
  return { content: [{ type: "text", text }] };
}
async function readReqBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
const mockWorld = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method !== "POST" || !url.pathname.endsWith("/mcp")) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    const raw = await readReqBody(req);
    const parsed = raw ? JSON.parse(raw) : undefined;
    const mcp = new Server({ name: "captured-world", version: "1.0.0" }, { capabilities: { tools: {} } });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolList }));
    mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
      const name = request.params.name;
      const args = (request.params.arguments ?? {});
      const entry = answerFromCapture(name, args);
      if (!entry) {
        log("world_missing", { tool: name, args: JSON.stringify(args).slice(0, 220) });
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: `no captured response for ${name}`, code: "replay_missing" }) }] };
      }
      if (!entry.ok) {
        const err = entry.error ?? {};
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: err.message ?? "world rejected", code: err.code ?? "world_error" }) }] };
      }
      return toolResultFrom(entry.result);
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, parsed);
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: String(error) }));
    } else res.end();
  }
});
await new Promise((resolve, reject) => {
  mockWorld.once("error", reject);
  mockWorld.listen(0, "127.0.0.1", () => resolve());
});
const worldPort = mockWorld.address().port;
const mockWorldUrl = `http://127.0.0.1:${worldPort}/mcp`;
log("capture_loaded", {
  capture_home: captureHome,
  replay_home: replayHome,
  items: capturedInbound.length,
  world_calls: worldCalls.length,
  tools: toolList.length,
  mock_world: mockWorldUrl,
});

// ---- Start a fresh harness front door (no relay) ----
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}
const frontPort = await freePort();
const replaySecret = `whsec_${randomBytes(18).toString("base64")}`;
const out = openSync(join(replayHome, "harness.log"), "a");
const child = spawn(process.execPath, ["dist/src/main.js"], {
  cwd: GENERIC,
  env: {
    ...process.env,
    HARNESS_HOME: replayHome,
    PORT: String(frontPort),
    HOST: "127.0.0.1",
    FRONTDOOR_SECRET: "",
    PUBLIC_URL: `http://127.0.0.1:${frontPort}`,
    BUDGET_USD: process.env.BUDGET_USD ?? "10",
    DELIVER_DEADLINE_MS: process.env.DELIVER_DEADLINE_MS ?? "120000",
    LLM_CACHE_DIR: process.env.LLM_CACHE_DIR ?? join(GENERIC, "run", "llm-cache"),
    TRANSPORT: "",
    RELAY_KEY: "",
  },
  stdio: ["ignore", out, out],
});
closeSync(out);
let childExited = false;
child.on("exit", (code, signal) => {
  childExited = true;
  log("harness_exit", { code, signal });
});
const frontUrl = `http://127.0.0.1:${frontPort}`;
const until = Date.now() + 20_000;
while (Date.now() < until) {
  if (childExited) throw new Error("the replayed harness exited before its front door came up");
  try {
    const health = await fetch(`${frontUrl}/health`);
    if (health.ok) break;
  } catch {}
  await sleep(200);
}

const client = new Client({ name: "capture-replay", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${frontUrl}/mcp`)));
const deliverTimeoutMs = Number(process.env.REPLAY_DELIVER_TIMEOUT_MS ?? 180_000);
const buildTimeoutMs = Number(process.env.REPLAY_BUILD_TIMEOUT_MS ?? String(75 * 60_000));
let activeProductId;
const replayed = [];

function replaceWorld(args) {
  if (!args || typeof args !== "object" || !args.world) return args;
  return {
    ...args,
    world: {
      ...args.world,
      mcp_url: mockWorldUrl,
      factory_token: "replay-factory",
      app_token: "replay-app",
      webhook_secret: replaySecret,
      inbound_url: `http://127.0.0.1:${frontPort}/products/${args.product_id ?? args.order_id ?? "replay"}/webhook`,
      inbound_secret: replaySecret,
    },
  };
}
async function callTool(name, args, timeoutMs = deliverTimeoutMs) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
  const text = result.content?.find((block) => block.type === "text")?.text ?? "";
  if (result.isError) return { error: text };
  return result.structuredContent ?? (text ? JSON.parse(text) : undefined);
}
async function waitLive(orderId) {
  const deadline = Date.now() + buildTimeoutMs;
  while (Date.now() < deadline) {
    if (childExited) throw new Error("replayed harness exited while building");
    const status = await callTool("order_status", { order_id: orderId }, 10_000);
    if (status?.state === "live") return status;
    if (status?.state === "failed") throw new Error(`order ${orderId} failed: ${status.note ?? "no reason"}`);
    await sleep(1500);
  }
  throw new Error(`order ${orderId} did not go live within ${buildTimeoutMs} ms`);
}
function isSynthetic(item) {
  const args = item.args ?? {};
  const worldUrl = args.world?.mcp_url;
  return worldUrl === "check-mcp_url" || String(args.order_id ?? "").startsWith("check-order_id") || String(args.product_id ?? "") === "check-order_id";
}
function signWebhook(id, timestamp, rawBody, secret) {
  const key = secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret, "utf8");
  const sig = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  return `v1,${sig}`;
}

try {
  const realItems = capturedInbound.filter((item) => !isSynthetic(item));
  const firstSubmitIndex = realItems.findIndex((item) => (item.kind === "call") && (item.tool === "submit_order") && (item.args?.kind === "new_product"));
  if (firstSubmitIndex < 0) throw new Error("captured items contain no real submit_order(new_product)");
  const first = realItems[firstSubmitIndex];
  const firstArgs = replaceWorld(first.args);
  activeProductId = firstArgs.product_id ?? firstArgs.order_id;
  const accepted = await callTool("submit_order", firstArgs, 20_000);
  log("submit_new_response", { order_id: firstArgs.order_id, accepted });
  const live = await waitLive(firstArgs.order_id);
  log("order_live", { order_id: firstArgs.order_id, release: live.release });

  // Replay every other captured item in order.
  for (let i = 0; i < realItems.length; i++) {
    if (i === firstSubmitIndex) continue;
    const item = realItems[i];
    const kind = String(item.kind ?? "").toLowerCase();
    if (kind === "webhook") {
      const productId = item.product_id ?? activeProductId;
      const type = item.type ?? item.webhook_type ?? item.event_type;
      if (!type || !productId) continue;
      let body = item.body ?? item.data ?? item.payload ?? {};
      if (typeof body === "string") {
        try { body = JSON.parse(body); } catch {}
      }
      const data = body && typeof body === "object" && body.data && typeof body.data === "object" ? body.data : body;
      const raw = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
      const webhookId = item.webhook_id ?? item.id ?? `replay-webhook-${i}`;
      const ts = String(Math.floor(Date.now() / 1000));
      const response = await fetch(`${frontUrl}/products/${encodeURIComponent(productId)}/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json", "webhook-id": webhookId, "webhook-timestamp": ts, "webhook-signature": signWebhook(webhookId, ts, raw, replaySecret) },
        body: raw,
        signal: AbortSignal.timeout(20_000),
      }).catch((error) => ({ status: 0, text: async () => String(error) }));
      const text = await response.text();
      log("replay_webhook", { type, product_id: productId, status: response.status, body: text.slice(0, 160) });
      replayed.push({ kind: "webhook", type, status: response.status });
      continue;
    }
    if (kind !== "call") continue;
    const tool = item.tool ?? item.name ?? item.method ?? item.call?.tool;
    const args = item.args ?? item.arguments ?? item.input ?? item.call?.args ?? {};
    if (tool === "describe" || tool === "order_status") continue;
    if (tool === "submit_order") {
      const nextArgs = replaceWorld(args);
      if (nextArgs.product_id) activeProductId = nextArgs.product_id;
      const answer = await callTool("submit_order", nextArgs, 20_000);
      log("replay_submit", { order_id: nextArgs.order_id, kind: nextArgs.kind, answer });
      replayed.push({ kind: "submit_order", order_id: nextArgs.order_id, answer });
      if (nextArgs.kind === "new_product") await waitLive(nextArgs.order_id);
      continue;
    }
    if (tool === "deliver") {
      const expected = capturedOutbound.get(item.message_id)?.output ?? capturedOutbound.get(item.message_id)?.error;
      const answer = await callTool("deliver", args, deliverTimeoutMs);
      log("replay_deliver", { request_id: args.request_id, kind: args.kind, answer: answer && typeof answer === "object" ? { status: answer.status, served_by_version: answer.served_by_version, summary: String(answer.summary ?? answer.error ?? "").slice(0, 120) } : answer });
      replayed.push({ kind: "deliver", request_id: args.request_id, answer, expected });
      continue;
    }
    log("replay_skipped_item", { tool, kind });
  }
  await sleep(Number(process.env.REPLAY_SETTLE_MS ?? "3000"));
  const summary = { capture_home: captureHome, replay_home: replayHome, replayed, deliveries: readJsonl(join(replayHome, "ledger", "deliveries.jsonl")) };
  writeFileSync(join(replayHome, "replay_report.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
  console.log("REPLAY DONE");
} catch (error) {
  log("replay_failed", { error: error instanceof Error ? error.message : String(error) });
  console.log("REPLAY FAILED");
  process.exitCode = 1;
} finally {
  await client.close().catch(() => undefined);
  child.kill("SIGTERM");
  await sleep(2000);
  if (!childExited) child.kill("SIGKILL");
  await new Promise((resolve) => mockWorld.close(() => resolve()));
}
