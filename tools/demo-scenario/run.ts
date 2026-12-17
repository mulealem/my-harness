import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { SdkDriver } from "../../src/agent/driver.js";
import { budgetUsdFromEnv, harnessPaths, MODEL, PACKAGE_ROOT, SECRETS_FILE } from "../../src/config.js";
import { Deployer } from "../../src/deploy/deployer.js";
import { OrderStore } from "../../src/frontdoor/orders.js";
import { IntentProxy } from "../../src/intent/proxy.js";
import { Ledger } from "../../src/ledger/ledger.js";
import { LlmGateway, readSecrets } from "../../src/llm/gateway.js";
import { StagePipeline } from "../../src/stages/pipeline.js";
import { TrafficChannel } from "../../src/traffic/channel.js";
import { logEvent } from "../../src/util/log.js";
import { startDemoWorld } from "./world.js";

/**
 * A real-model demo on a scenario the harness has never seen (Maple Library,
 * not the returns desk): discovery asks its people through the SDK agent, the
 * architect plans, the builder builds in the sandbox with deepseek-flash, the
 * verifier checks and the harness deploys; then two deliveries are sent and
 * the world state is printed. Opt-in: DEMO_REAL=1 npm run demo.
 * (The scripted equivalents run in npm test with no model calls.)
 */
if (process.env.DEMO_REAL !== "1") {
  console.log("Set DEMO_REAL=1 to run the live demo (real deepseek-flash calls, Docker needed). The scripted version runs in `npm test`.");
  process.exit(0);
}
const secrets = await readSecrets(SECRETS_FILE);
const apiKey = secrets.DEEPSEEK_API_KEY;
if (!apiKey) throw new Error(`DEEPSEEK_API_KEY is not in ${SECRETS_FILE}`);
const nonce = `nonce-${randomBytes(16).toString("hex")}`;
const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
const paths = harnessPaths(join(PACKAGE_ROOT, "run", `demo-${stamp}`));
const budgetUsd = budgetUsdFromEnv(3);
const ledger = new Ledger(paths.ledger);
const gateway = await new LlmGateway({ apiKey, authToken: nonce, model: MODEL, budgetUsd, killFile: paths.killFile, logPath: join(paths.ledger, "llm_calls.jsonl") }).start(0, "0.0.0.0");
const gatewayHostUrl = `http://127.0.0.1:${new URL(gateway.url).port}`;
const intent = await new IntentProxy({ gatewayUrl: gatewayHostUrl, gatewayToken: nonce, model: MODEL }).start(0);
const world = await startDemoWorld();
const orders = new OrderStore(paths.state);
await orders.open();
const deployer = new Deployer(paths);
const traffic = new TrafficChannel({ target: (productId) => deployer.target(productId), ledger });
const driver = new SdkDriver({ paths, gatewayHostUrl, gatewayToken: nonce });
const pipeline = new StagePipeline({
  paths,
  ledger,
  driver,
  deployer,
  traffic,
  gatewayUrl: gatewayHostUrl,
  gatewayToken: nonce,
  intentUrl: intent.url,
  onOrderUpdate: (id, patch) => orders.update(id, patch),
});

const orderInput = {
  order_id: "maple-order-1",
  run_id: "demo-run",
  kind: "new_product" as const,
  client_name: "Maple Library",
  request_text: "Build a loans desk that handles a member's request to renew a book: a loan that is not overdue may be renewed once for 14 more days, unless another member has reserved it; an overdue, reserved, lost or disputed loan goes to a librarian; keep the library's systems up to date and reply to the member.",
  world: { mcp_url: world.url, factory_token: "factory-demo", app_token: "app-demo", webhook_secret: "whsec_maples-library" },
  virtual_now: "2026-12-14T09:00:00Z",
};
logEvent("demo_start", { home: paths.root, world: world.url, model: MODEL, budget_usd: budgetUsd });
try {
  orders.create(orderInput, "maple-order-1", { accepted: true, product_id: "maple-order-1" });
  await pipeline.handleOrder(orders.get("maple-order-1")!);
  const afterBuild = orders.get("maple-order-1")!;
  console.log(JSON.stringify({ state: afterBuild.state, release: afterBuild.release, note: afterBuild.note }));
  if (afterBuild.state !== "live") throw new Error(`the demo did not go live: ${afterBuild.note}`);
  const one = await traffic.deliver({ product_id: "maple-order-1", request_id: "D-1", kind: "loan.event", virtual_now: "2026-12-14T09:30:00Z", payload: { member_id: "M-1", loan_id: "L-1" } });
  const two = await traffic.deliver({ product_id: "maple-order-1", request_id: "D-2", kind: "loan.event", virtual_now: "2026-12-14T09:35:00Z", payload: { member_id: "M-2", loan_id: "L-2" } });
  console.log(
    JSON.stringify({
      deliveries: [one, two],
      renewals: world.state.renewals,
      statuses: world.state.statuses,
      replies: world.state.replies.length,
      announcements: world.state.announcements.length,
      calls: world.state.calls.length,
    }),
  );
  const ok = one.status === "handled" && two.status === "handled" && world.state.renewals["L-1"].renewals >= 1 && world.state.renewals["L-2"].renewals === 0;
  console.log(ok ? "DEMO OK" : "DEMO CHECK FAILED");
  if (!ok) process.exitCode = 1;
} finally {
  await deployer.stopAll();
  await world.close();
  await intent.close();
  await gateway.close();
}
