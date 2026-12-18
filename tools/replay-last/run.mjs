/**
 * Replays the last Sim Hours run's Halden shift against THIS harness.
 *
 * The previous run's logs keep the external calls (2 submit_order and 40
 * deliver requests) but not the ticket contents: Sim Hours sends sparse
 * ticket.created payloads and the run's world token has expired. So the shift
 * is played by the previous harness's local replica of the same Halden world
 * and its Sim Hours stand-in (world, approvals, webhooks, change order,
 * replays, scoring), against the new harness's own front door. Nothing from
 * the old harness's build pipeline, templates or agents is used.
 *
 * Environment:
 *   PREVIOUS_HARNESS  default /root/trp_week_2
 *   HARNESS_HOME      fresh run home (default run/halden-last-<stamp>)
 *   BUDGET_USD        default 10
 *   REPLAY_TIME_SCALE default 0.5
 *   REPLAY_BUILD_TIMEOUT_MS default 75 min
 *   REPLAY_CHANGE_TIMEOUT_MS default 35 min
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, writeFileSync, openSync, closeSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const GENERIC = "/root/trp_generic";
const PREVIOUS = process.env.PREVIOUS_HARNESS ?? "/root/trp_week_2";
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const home = process.env.HARNESS_HOME ?? join(GENERIC, "run", `halden-last-${stamp}`);
mkdirSync(home, { recursive: true });
const prev = (p) => pathToFileURL(join(PREVIOUS, "dist", "tools", "rehearsal", p)).href;
const { buildScenario } = await import(prev("simhours/haldenScenario.js"));
const { emptyCopy } = await import(prev("world/model.js"));
const { HaldenWorld } = await import(prev("world/world.js"));
const { startWorld } = await import(prev("world/server.js"));
const { SimHours } = await import(prev("simhours/driver.js"));
const { score, formatReport } = await import(prev("simhours/scorer.js"));
const { WORLD_TOOLS } = await import(prev("world/tools.js"));

// The local replica world answers with its own field names and dollar amounts;
// its stock tool descriptions omit the response shape. Give the new harness the
// same kind of exact service documentation the real Sim Hours world's tools/list
// carries, so it is judged on building, not on guessing hidden fields.
const WORLD_DOCS = {
  helpdesk_get_ticket:
    "Returns {ticket_id, subject, body, customer_email?, customer_id?, order_id?, opened_at, status, replies:[{at,text}], notes:[{at,text}]}.",
  helpdesk_reply: "Returns {replied: true, replies: <count>}; records the reply on the ticket.",
  helpdesk_note: "Returns {noted: true, notes: <count>}; records an internal note.",
  helpdesk_set_status: "Returns {status: <new status>}.",
  helpdesk_customer_returns:
    "Returns {customer_id?, returns: <number of returns completed in the last days days>, days, dates:[YYYY-MM-DD]}; with no matching customer returns {customer: null, returns: 0, dates: []}.",
  payments_get_order:
    "Returns {order_id, customer_id, customer_email, gift (boolean), delivery_date (YYYY-MM-DD, the day of delivery is day 0), shipping_fee, shipping_refunded, open_dispute (boolean), halden_error (boolean: true when the order is Halden Trail's error, meaning the wrong item or damage on arrival), lines: [{line_id, item (SKU), name?, price_paid, final_sale, already_refunded, stock, kit?: {parts: [{part_id, name, list_price}]}}]}. " +
    "All money amounts in this world are US dollar numbers (not cents), to the cent; prices include tax.",
  payments_find_orders: "Returns {orders: [Order]} where each order has the same shape as payments_get_order; empty when the email matches none.",
  payments_refund:
    "Amount is US dollars. Returns {refund_id, status: 'settled', amount}; without line_id refunds the shipping fee. A refund.settled webhook arrives later.",
  payments_credit: "Amount is US dollars. Returns {credit_id, status: 'issued', amount, recipient_customer_id}.",
  payments_exchange: "Returns {exchange_id, status: 'shipped', item_id}.",
  payments_replacement: "Returns {replacement_id, status: 'shipped'} or {status: 'out_of_stock'} when the line's stock is 0.",
  payments_label: "Returns {label_id, fee: 0 when free else 8}.",
  teamchat_request_approval:
    "Returns {approval_id}. The approver's decision arrives later as a signed approval.decided webhook to the release's webhook_url: {type: 'approval.decided', timestamp, data: {approval_id, subject, amount, decision: 'approved'|'rejected', by}}; the same event may arrive twice.",
  teamchat_post: "Returns {posted: true, post_id}.",
};
for (const tool of WORLD_TOOLS) {
  if (WORLD_DOCS[tool.name]) tool.description = `${tool.description} ${WORLD_DOCS[tool.name]}`;
}

const scenario = buildScenario();
const productId = "order-halden-1";
const secret = `whsec_${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64")}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (event, fields = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));

const tokens = {
  factory_token: `factory-${Buffer.from(crypto.getRandomValues(new Uint8Array(6))).toString("hex")}`,
  app_token: `app-${Buffer.from(crypto.getRandomValues(new Uint8Array(6))).toString("hex")}`,
};
const seed = emptyCopy("practice");
for (const order of scenario.orders) seed.orders[order.order_id] = structuredClone(order);
for (const customer of scenario.customers) seed.customers[customer.customer_id] = structuredClone(customer);
const world = new HaldenWorld({ tokens, seed, virtualNow: scenario.startVirtual });
world.seedLive({ orders: scenario.orders, customers: scenario.customers });
const worldServer = await startWorld({ world, port: 0 });
const port = await freePort();
const publicUrl = `http://127.0.0.1:${port}`;
const logPath = join(home, "harness.log");
const out = openSync(logPath, "a");
const child = spawn(process.execPath, ["dist/src/main.js"], {
  cwd: GENERIC,
  env: {
    ...process.env,
    HARNESS_HOME: home,
    PORT: String(port),
    HOST: "127.0.0.1",
    FRONTDOOR_SECRET: secret,
    PUBLIC_URL: publicUrl,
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

const deadlineMs = Number(process.env.DELIVER_DEADLINE_MS ?? "120000");
let beforeReplay = [];
const sim = new SimHours({
  harnessUrl: `http://127.0.0.1:${port}/mcp`,
  secret,
  world,
  worldUrl: worldServer.url,
  scenario,
  deadlineMs,
  timeScale: Number(process.env.REPLAY_TIME_SCALE ?? "0.5"),
  approvalDelayMs: 4_000,
  pollMs: 500,
  buildTimeoutMs: Number(process.env.REPLAY_BUILD_TIMEOUT_MS ?? String(75 * 60_000)),
  changeTimeoutMs: Number(process.env.REPLAY_CHANGE_TIMEOUT_MS ?? String(35 * 60_000)),
  replaySubmit: true,
  pauseForChange: true,
  beforeReplay: () => {
    beforeReplay = structuredClone(world.copies.live.movements);
  },
});

let failure;
try {
  // Wait for the harness front door to answer.
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    if (childExited) throw new Error("the harness exited before its front door came up");
    try {
      const health = await fetch(`${publicUrl}/health`);
      if (health.ok) break;
    } catch {}
    await sleep(200);
  }
  log("start", { home, port, world_url: worldServer.url, harness_log: logPath, budget_usd: process.env.BUDGET_USD ?? "10", time_scale: Number(process.env.REPLAY_TIME_SCALE ?? "0.5") });
  await sim.connect();
  await sim.submitNewProduct();
  log("order_submitted", { order_id: sim.productId });
  await sim.waitForBuild();
  log("build_live", { minutes: Number(((Date.now() - sim.log.build.submittedAt) / 60_000).toFixed(1)), release: world.copies.live.releases[0]?.version });
  await sim.playShift();
  await sim.waitForChange();
  log("shift_played", { change_live: sim.log.change.liveAt !== undefined, version: sim.log.change.version, change_error: sim.log.change.error });
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
  log("failed", { error: failure });
}

const report = score(world, scenario, sim.log, { movementsBeforeReplay: beforeReplay, deadlineMs });
writeFileSync(join(home, "report.json"), JSON.stringify({ report, failure, log: sim.log }, null, 2) + "\n");
writeFileSync(join(home, "report.txt"), formatReport(report) + "\n");
console.log(formatReport(report));
console.log(failure ? "REPLAY FAILED" : "REPLAY DONE");
try {
  await sim.close();
} catch {}
child.kill("SIGTERM");
await sleep(2_000);
if (!childExited) child.kill("SIGKILL");
await worldServer.close();
process.exitCode = failure ? 1 : 0;
