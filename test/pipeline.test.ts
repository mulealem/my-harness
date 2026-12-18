import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mkdir, symlink, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ScriptedDriver, successResult, type AgentJob } from "../src/agent/driver.js";
import { PACKAGE_ROOT } from "../src/config.js";
import { Deployer } from "../src/deploy/deployer.js";
import { applyMoldChanges } from "../src/discovery/spec.js";
import type { ChangeExtraction, Mold, WorldSpec } from "../src/discovery/types.js";
import type { Order } from "../src/frontdoor/orders.js";
import { OrderStore } from "../src/frontdoor/orders.js";
import { Ledger } from "../src/ledger/ledger.js";
import { StagePipeline } from "../src/stages/pipeline.js";
import { TrafficChannel } from "../src/traffic/channel.js";
import { run, type RunResult } from "../src/util/proc.js";
import { removeHome, tempHome } from "./helpers.js";

/** A generic scenario that is not the returns desk: a small library loans desk, with its own world tools. */
const WORLD: WorldSpec = {
  client: "Maple Library",
  brief: "Maple Library lends books to members and renews loans.",
  virtual_now: "2026-12-14T09:00:00Z",
  people: [{ id: "dana", name: "Dana", role: "head librarian" }],
  tools: [
    { name: "library_get_loan", description: "One loan: member, item, due date and status. Amounts in cents.", input_schema: { type: "object", properties: { loan_id: { type: "string" } }, required: ["loan_id"] } },
    { name: "library_renew", description: "Renew one loan for 14 more days.", input_schema: { type: "object", properties: { loan_id: { type: "string" }, idempotency_key: { type: "string" } }, required: ["loan_id", "idempotency_key"] } },
  ],
};

const MOLD: Mold = {
  version: 1,
  product_id: "maple-order-1",
  client: "Maple Library",
  request: "Build a loans desk that renews loans.",
  what_it_does: "Renews loan requests for a library.",
  rules: [
    { id: "R1", text: "A loan that is not overdue may be renewed once.", source: { kind: "person", persona: "dana", question: "Renewals?", answer: "A loan that is not overdue may be renewed once." }, status: "stated" },
    { id: "R2", text: "A renewal adds 14 days to the due date.", source: { kind: "person", persona: "dana", question: "How long?", answer: "A renewal adds 14 days." }, status: "stated" },
  ],
  facts: ["Deliveries of kind loan.request carry loan_id only; library_get_loan returns the rest.", "Replies are signed Maple Library."],
  style: { reply: "Plain and short.", sign_off: "Maple Library" },
  channels: ["#library-desk"],
  success_measures: ["Routine renewals close without a person."],
  coverage: [],
  defaults: [],
  questions_asked: 4,
  history: [],
};

const FLOW_V1 = `
import type { HandleRequest, HandleResponse, WebhookEnvelope } from "./contract.js";
import type { IntentReader } from "./intent.js";
import type { Journal } from "./journal.js";
import type { World } from "./world.js";

export interface FlowDeps {
  journal: Journal;
  world: World;
  intent: IntentReader;
  version: string;
}

export async function handleDelivery(request: HandleRequest, deps: FlowDeps): Promise<HandleResponse> {
  const prior = await deps.journal.read<HandleResponse>("request", request.request_id);
  if (prior) return prior;
  const response: HandleResponse = {
    request_id: request.request_id,
    status: "handled",
    served_by_version: deps.version,
    summary: request.kind === "loan.request" ? "renewed" : "rejected: unknown kind",
  };
  await deps.journal.write("request", request.request_id, response);
  return response;
}

export async function handleWebhook(_envelope: WebhookEnvelope, _deps: FlowDeps): Promise<void> {}
`;

const FLOW_V2 = FLOW_V1.replace('"renewed"', '"renewed twice"');

function flowTest(summary: string): string {
  return `import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal } from "../src/journal.js";
import { handleDelivery } from "../src/flow.js";

test("a loan request is answered and a repeat returns the first answer", async () => {
  const dir = await mkdtemp(join(tmpdir(), "flow-test-"));
  try {
    const deps = { journal: new Journal(dir), world: {} as never, intent: {} as never, version: "1.0.0" };
    const first = await handleDelivery({ request_id: "r1", kind: "loan.request", virtual_now: "2026-12-14T09:00:00Z", payload: {} }, deps);
    assert.equal(first.status, "handled");
    assert.equal(first.summary, "${summary}");
    const again = await handleDelivery({ request_id: "r1", kind: "loan.request", virtual_now: "2026-12-14T09:00:00Z", payload: {} }, deps);
    assert.deepEqual(again, first);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
`;
}

const PLAN = {
  architecture: "src/flow.ts answers loan.request; a journal makes repeats idempotent.",
  issues: [
    {
      title: "Answer loan requests",
      body: "Replace src/flow.ts's placeholder handleDelivery so a loan.request is answered handled with summary renewed; keep request_id idempotency; add test/flow.test.ts.",
      rule_ids: ["R1", "R2"],
      behaviours: ["A loan.request is answered handled with summary renewed.", "A repeated request_id returns the first answer."],
      files: ["src/flow.ts", "test/flow.test.ts"],
      tests: [{ name: "a loan request is answered", given: "a loan.request", when: "handleDelivery runs", then: "status is handled and summary is renewed" }],
    },
  ],
};

const CHANGE: ChangeExtraction = {
  summary: "Renewals are allowed twice.",
  changes: [{ rule_id: "R1", new_text: "A loan that is not overdue may be renewed twice.", cited_quote: "renewals are allowed twice" }],
};

const CHANGE_PLAN = {
  architecture: "The flow changes the renewal summary.",
  issues: [
    {
      title: "Allow a second renewal CHANGE-TWICE",
      body: "Change the renewal summary to renewed twice and update test/flow.test.ts.",
      rule_ids: ["R1"],
      behaviours: ["A renewal requested twice is answered renewed twice."],
      files: ["src/flow.ts", "test/flow.test.ts"],
      tests: [{ name: "a twice-renewed loan", given: "a renewed loan", when: "the second renewal is asked", then: "summary is renewed twice" }],
    },
  ],
};

test("scripted end-to-end: discover -> plan -> build with harness test gate -> verify -> deploy -> deliver -> change live", async (t) => {
  const { home, paths } = await tempHome();
  const orders = new OrderStore(paths.state);
  await orders.open();
  const ledger = new Ledger(paths.ledger);
  const deployer = new Deployer(paths);
  const traffic = new TrafficChannel({ target: (productId) => deployer.target(productId), ledger });
  let builderCalls = 0;
  let architectCalls = 0;

  const driver = new ScriptedDriver(async (job: AgentJob) => {
    const dir = job.productDir!;
    if (job.role === "architect") {
      architectCalls++;
      const change = job.prompt.includes("CHANGE to the product");
      return successResult({ structured: change ? CHANGE_PLAN : PLAN, text: "planned" });
    }
    if (job.role === "verifier") {
      const expected = [...job.prompt.matchAll(/^- (R\d+) \[/gm)].map((match) => match[1]);
      const ruleIds = expected.length > 0 ? expected : ["R1", "R2"];
      return successResult({
        structured: {
          verdicts: ruleIds.map((rule_id) => ({ rule_id, status: "met", evidence: "src/flow.ts: handleDelivery" })),
          problems: [],
        },
        text: "all met",
      });
    }
    if (job.role === "builder") {
      builderCalls++;
      const change = job.prompt.includes("CHANGE-TWICE") || job.prompt.includes("Change order");
      const summary = change ? "renewed twice" : "renewed";
      await writeFile(join(dir, "src", "flow.ts"), change ? FLOW_V2 : FLOW_V1);
      await writeFile(join(dir, "test", "flow.test.ts"), flowTest(summary));
      if (!change && builderCalls === 2) await writeFile(join(dir, "src", "policy.ts"), "export const RENEWAL_DAYS = 14;\n");
      assert.ok(job.mode === "container");
      assert.equal(job.productId, "maple-order-1");
      return successResult({ text: "implemented the issue", sessionId: "builder-session" });
    }
    return successResult({});
  });

  const runProductTests = async (productDir: string): Promise<RunResult> => {
    // The scripted driver writes on the host, so the product gets the harness's dependencies for host tests.
    await symlink(join(PACKAGE_ROOT, "node_modules"), join(productDir, "node_modules"), "dir").catch(() => undefined);
    // A child node --test that sees this runner's own context skips its files; run it with a clean env.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("NODE_TEST_")));
    return run("npm", ["test", "--silent"], { cwd: productDir, timeoutMs: 120_000, env });
  };

  const pipeline = new StagePipeline({
    paths,
    ledger,
    driver,
    deployer,
    traffic,
    gatewayUrl: "http://127.0.0.1:9",
    gatewayToken: "unused",
    runProductTests,
    discover: async () => ({ mold: MOLD, world: WORLD, exchanges: [] }),
    changeDiscover: async (_order, previous) => ({ mold: applyMoldChanges({ order_id: "maple-change-1", request_text: "From now on renewals are allowed twice." }, previous, CHANGE), change: CHANGE }),
    announceBuild: async () => ({ seq: 1 }),
    reportChangeLive: async () => ({ seq: 2 }),
    onOrderUpdate: (orderId, patch) => orders.update(orderId, patch),
  });

  const baseInput = {
    run_id: "run-1",
    client_name: "Maple Library",
    request_text: "Build a loans desk that renews loans.",
    world: { mcp_url: "http://127.0.0.1:9/mcp", factory_token: "f", app_token: "a", webhook_secret: "whsec_x" },
    virtual_now: "2026-12-14T09:00:00Z",
  };
  orders.create({ ...baseInput, order_id: "maple-order-1", kind: "new_product" }, "maple-order-1", { accepted: true, product_id: "maple-order-1" });
  const order = orders.get("maple-order-1")!;
  try {
    await pipeline.handleOrder(order);
    const product = orders.get("maple-order-1")!;
    assert.equal(product.state, "live");
    assert.equal(product.release, "1.0.0");
    assert.equal(deployer.liveVersion("maple-order-1")?.version, "1.0.0");
    const body = await readFile(join(paths.products, "maple-order-1", "issues", "001-answer-loan-requests.md"), "utf8");
    assert.match(body, /status: closed/);
    const log = await run("git", ["-C", join(paths.products, "maple-order-1"), "log", "-1", "--format=%B"], {});
    assert.match(log.stdout, /Harness: claude-agent-sdk/);
    assert.match(log.stdout, /Model: deepseek-flash/);
    const modelLog = await ledger.read<{ stage: string }>("stages.jsonl");
    assert.ok(modelLog.some((row) => row.stage === "discovery"));
    assert.ok(modelLog.some((row) => row.stage === "verify-result"));

    const first = await traffic.deliver({ product_id: "maple-order-1", request_id: "r-1", kind: "loan.request", virtual_now: "2026-12-14T10:00:00Z", payload: { loan_id: "L-1" } });
    assert.equal(first.status, "handled");
    assert.equal(first.summary, "renewed");
    assert.equal(first.served_by_version, "1.0.0");
    assert.deepEqual(await traffic.deliver({ product_id: "maple-order-1", request_id: "r-1", kind: "loan.request", virtual_now: "2026-12-14T10:00:00Z", payload: {} }), first);

    // Change order while 1.0.0 is live.
    orders.create({ ...baseInput, order_id: "maple-change-1", kind: "change", product_id: "maple-order-1", request_text: "From now on renewals are allowed twice." }, "maple-order-1", { accepted: true, product_id: "maple-order-1" });
    const changeOrder = orders.get("maple-change-1")!;
    await pipeline.handleOrder(changeOrder);
    const changed = orders.get("maple-change-1")!;
    assert.equal(changed.state, "live");
    assert.equal(changed.release, "1.1.0");
    assert.equal(architectCalls, 1, "a change uses the focused builder issue, not another architect round");
    assert.equal(deployer.liveVersion("maple-order-1")?.version, "1.1.0");
    const second = await traffic.deliver({ product_id: "maple-order-1", request_id: "r-2", kind: "loan.request", virtual_now: "2026-12-14T11:00:00Z", payload: { loan_id: "L-2" } });
    assert.equal(second.status, "handled");
    assert.equal(second.summary, "renewed twice");
    assert.equal(second.served_by_version, "1.1.0");
    const releases = await ledger.read<{ event?: string; version?: string }>("releases.jsonl");
    assert.ok(releases.some((row) => row.event === "change_live" && row.version === "1.1.0"));
    await delay(150);
  } finally {
    await deployer.stopAll();
    await removeHome(home);
  }
});

test("a builder that fails the tests is retried with the test output and the issue is not closed until they pass", async () => {
  const { home, paths } = await tempHome();
  const orders = new OrderStore(paths.state);
  await orders.open();
  const ledger = new Ledger(paths.ledger);
  const deployer = new Deployer(paths);
  const traffic = new TrafficChannel({ target: (id) => deployer.target(id), ledger });
  let builderAttempts = 0;
  const prompts: string[] = [];
  const driver = new ScriptedDriver(async (job: AgentJob) => {
    if (job.role === "architect") return successResult({ structured: PLAN });
    if (job.role === "verifier") return successResult({ structured: { verdicts: [{ rule_id: "R1", status: "met", evidence: "x" }, { rule_id: "R2", status: "met", evidence: "x" }], problems: [] } });
    if (job.role === "builder") {
      prompts.push(job.prompt);
      builderAttempts++;
      if (builderAttempts === 1) {
        // Break the product: a failing test.
        await writeFile(join(job.productDir!, "test", "broken.test.ts"), 'import { test } from "node:test"; import { strict as assert } from "node:assert"; test("broken", () => { assert.equal(1, 2); });\n');
      } else {
        await writeFile(join(job.productDir!, "test", "broken.test.ts"), 'import { test } from "node:test"; import { strict as assert } from "node:assert"; test("fixed", () => { assert.equal(1, 1); });\n');
        await writeFile(join(job.productDir!, "src", "flow.ts"), FLOW_V1);
        await writeFile(join(job.productDir!, "test", "flow.test.ts"), flowTest("renewed"));
      }
      return successResult({ text: "done", sessionId: "s1" });
    }
    return successResult({});
  });
  const runProductTests = async (productDir: string): Promise<RunResult> => {
    await symlink(join(PACKAGE_ROOT, "node_modules"), join(productDir, "node_modules"), "dir").catch(() => undefined);
    // A child node --test that sees this runner's own context skips its files; run it with a clean env.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("NODE_TEST_")));
    return run("npm", ["test", "--silent"], { cwd: productDir, timeoutMs: 120_000, env });
  };
  const pipeline = new StagePipeline({
    paths, ledger, driver, deployer, traffic, gatewayUrl: "http://127.0.0.1:9", gatewayToken: "x", runProductTests,
    discover: async () => ({ mold: MOLD, world: WORLD, exchanges: [] }),
    announceBuild: async () => ({ seq: 1 }),
    reportChangeLive: async () => ({ seq: 2 }),
    onOrderUpdate: (orderId, patch) => orders.update(orderId, patch),
  });
  orders.create({ order_id: "maple-order-2", run_id: "run-1", kind: "new_product", client_name: "Maple Library", request_text: "Build a loans desk.", world: { mcp_url: "http://127.0.0.1:9/mcp", factory_token: "f", app_token: "a" }, virtual_now: "2026-12-14T09:00:00Z" }, "maple-order-2", { accepted: true, product_id: "maple-order-2" });
  try {
    await pipeline.handleOrder(orders.get("maple-order-2")!);
    assert.equal(builderAttempts, 2, "the builder was asked twice");
    assert.match(prompts[1], /THE TEST OUTPUT/);
    assert.match(prompts[1], /broken/);
    assert.equal(orders.get("maple-order-2")!.state, "live");
  } finally {
    await deployer.stopAll();
    await removeHome(home);
  }
});
