import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { budgetUsdFromEnv, MODEL, harnessPaths, SECRETS_FILE } from "./config.js";
import { Deployer } from "./deploy/deployer.js";
import { Frontdoor } from "./frontdoor/frontdoor.js";
import { startFrontdoorHttp } from "./frontdoor/mcpServer.js";
import { OrderStore } from "./frontdoor/orders.js";
import { IntentProxy } from "./intent/proxy.js";
import { Ledger } from "./ledger/ledger.js";
import { LlmGateway, readSecrets } from "./llm/gateway.js";
import { RelayAdapter } from "./relay/adapter.js";
import { SdkDriver } from "./agent/driver.js";
import { StagePipeline } from "./stages/pipeline.js";
import { TrafficChannel } from "./traffic/channel.js";
import { WorldGate } from "./world/gate.js";
import { logEvent } from "./util/log.js";

/**
 * Entry point: the front door (MCP over Streamable HTTP on PORT, and/or the
 * Sim Hours Relay when TRANSPORT=relay or RELAY_KEY is set), the pipeline
 * that builds and changes products with Claude Agent SDK sessions on
 * deepseek-flash, and the LLM gateway that holds the only model key.
 */
const paths = harnessPaths();
const secrets = await readSecrets(SECRETS_FILE);
const apiKey = secrets.DEEPSEEK_API_KEY;
if (!apiKey) throw new Error(`DEEPSEEK_API_KEY is not in ${SECRETS_FILE}`);
const budgetUsd = budgetUsdFromEnv(2);
const nonce = `nonce-${randomBytes(16).toString("hex")}`;
const ledger = new Ledger(paths.ledger);
const gateway = await new LlmGateway({
  apiKey,
  authToken: nonce,
  model: MODEL,
  budgetUsd,
  killFile: paths.killFile,
  logPath: join(paths.ledger, "llm_calls.jsonl"),
  capturePath: join(paths.ledger, "llm_messages.jsonl"),
  ...(process.env.LLM_CACHE_DIR ? { cacheDir: process.env.LLM_CACHE_DIR } : {}),
}).start(0, "0.0.0.0");
const gatewayHostUrl = `http://127.0.0.1:${new URL(gateway.url).port}`;
const intent = await new IntentProxy({ gatewayUrl: gatewayHostUrl, gatewayToken: nonce, model: MODEL }).start(0, "127.0.0.1");

const orders = new OrderStore(paths.state);
await orders.open();
const deployer = new Deployer(paths);
const deadlineMs = Number(process.env.DELIVER_DEADLINE_MS ?? 60_000);
const traffic = new TrafficChannel({ target: (productId) => deployer.target(productId), ledger, deadlineMs });
const worldGate = await new WorldGate({ ledgerDir: paths.ledger }).start(0, "127.0.0.1");
const driver = new SdkDriver({ paths, gatewayHostUrl, gatewayToken: nonce, image: process.env.TRP_BUILDER_IMAGE });
const relayMode = process.env.TRANSPORT === "relay" || Boolean(process.env.RELAY_KEY);

const pipeline = new StagePipeline({
  paths,
  ledger,
  driver,
  deployer,
  traffic,
  gatewayUrl: gatewayHostUrl,
  gatewayToken: nonce,
  intentUrl: intent.url,
  relayMode,
  worldGate,
  publicUrl: process.env.PUBLIC_URL,
  onOrderUpdate: (orderId, patch) => orders.update(orderId, patch),
});

const frontdoor = new Frontdoor({
  orders,
  deliver: (input) => traffic.deliver(input),
  onOrderSubmitted: (order) => {
    if (order.kind === "change") traffic.beginChange(order.product_id, order.virtual_now);
  },
  onOrder: (order) => pipeline.handleOrder(order),
});

const http = await startFrontdoorHttp({
  frontdoor,
  port: Number(process.env.PORT ?? 4310),
  host: process.env.HOST ?? "127.0.0.1",
  secret: process.env.FRONTDOOR_SECRET,
  forwardWebhook: async (productId, rawBody, headers) => {
    const target = deployer.target(productId);
    if (!target) return { status: 503, body: JSON.stringify({ error: "no live version" }) };
    const response = await fetch(`${target.baseUrl}/webhook`, { method: "POST", headers, body: rawBody, signal: AbortSignal.timeout(10_000) });
    return { status: response.status, body: await response.text() };
  },
});

logEvent("pipeline", { kind: "claude-agent-sdk", model: MODEL, budget_usd: budgetUsd, intent_url: intent.url, frontdoor_url: http.url, home: paths.root, relay: relayMode, ...(process.env.LLM_CACHE_DIR ? { llm_cache: process.env.LLM_CACHE_DIR } : {}) });

// Optional rescue mode: re-run an order that failed locally on a transient harness error while the SimHours run is still open.
if (process.env.RESUME_ORDER_ID) {
  const resumeId = process.env.RESUME_ORDER_ID;
  const resume = orders.get(resumeId);
  if (!resume) logEvent("resume_skipped", { order_id: resumeId, reason: "unknown order" });
  else {
    orders.update(resumeId, { state: "queued", stage: "resume", note: "resuming after a transient harness error" });
    logEvent("resume_order", { order_id: resumeId, product_id: resume.product_id, kind: resume.kind });
    setImmediate(() => {
      void Promise.resolve(pipeline.handleOrder(orders.get(resumeId)!, { resume: true })).catch((error: unknown) => {
        logEvent("resume_failed", { order_id: resumeId, error: error instanceof Error ? error.message : String(error) });
      });
    });
  }
}

let relay: RelayAdapter | undefined;
if (relayMode) {
  const relayKey = process.env.RELAY_KEY;
  if (!relayKey) {
    console.error("TRANSPORT=relay needs RELAY_KEY (sourced from /root/.config/trp/simhours_relay.env)");
    process.exit(2);
  }
  const relayUrl = process.env.RELAY_URL ?? "https://simhours.10academy.org/api/mcp/relay";
  relay = new RelayAdapter({
    url: relayUrl,
    key: relayKey,
    frontdoor,
    waitSeconds: Number(process.env.RELAY_WAIT_S ?? 20),
    ledgerDir: paths.ledger,
    webhookTarget: (productHint) => {
      const productId = productHint ?? orders.all().map((order) => order.product_id).find((id) => deployer.target(id) !== undefined);
      if (!productId) return undefined;
      const target = deployer.target(productId);
      if (!target) return undefined;
      const order = orders.forProduct(productId)[0];
      return { productId, version: target.version, baseUrl: target.baseUrl, secret: order?.world.webhook_secret ?? "" };
    },
  });
  await relay.run();
} else {
  logEvent("frontdoor_http", { url: http.url });
}

const stop = async () => {
  relay?.stop();
  await relay?.close().catch(() => undefined);
  await deployer.stopAll();
  await worldGate.close().catch(() => undefined);
  await intent.close();
  await http.close().catch(() => undefined);
  await gateway.close().catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
