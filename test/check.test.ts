import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ScriptedDriver } from "../src/agent/driver.js";
import { Deployer } from "../src/deploy/deployer.js";
import type { Order } from "../src/frontdoor/orders.js";
import { Ledger } from "../src/ledger/ledger.js";
import { STUB_MARKER, isContractCheckWorld } from "../src/stages/check.js";
import { StagePipeline } from "../src/stages/pipeline.js";
import { TrafficChannel } from "../src/traffic/channel.js";
import { removeHome, tempHome } from "./helpers.js";

function order(overrides: Partial<Order> = {}): Order {
  const now = new Date().toISOString();
  return {
    order_id: "check-order-1",
    run_id: "check-run-id",
    kind: "new_product",
    product_id: "check-order-1",
    client_name: "Contract check shop",
    request_text: "Build an app that refunds what each ticket asks for and tells the customer.",
    world: { mcp_url: "http://127.0.0.1:9/mcp", factory_token: "f", app_token: "a", webhook_secret: "whsec_test" },
    virtual_now: "2026-01-05T09:00:00Z",
    received_at: now,
    state: "queued",
    history: [],
    ...overrides,
  };
}

test("only a world brief that asks for the non-graded contract check with a stub release is detected as contract check", () => {
  assert.equal(
    isContractCheckWorld({
      client: "Contract check shop",
      brief: "**Contract check** (does not use a graded attempt). Skip questions if you like, call `mark_build_complete` with a stub release, then answer the five virtual minutes of deliveries.",
    }),
    true,
  );
  assert.equal(isContractCheckWorld({ client: "Maple Library", brief: "Build a loans desk that renews loans for members." }), false);
  assert.equal(isContractCheckWorld({ client: "Halden Trail", brief: "We sell outdoor gear online and get return requests." }), false);
});

test("stub mode releases 1.0.0 with no agent calls, answers every delivery handled and idempotently, then re-releases 1.1.0 for a change", async () => {
  const { home, paths } = await tempHome();
  const ledger = new Ledger(paths.ledger);
  const deployer = new Deployer(paths);
  const traffic = new TrafficChannel({ target: (productId) => deployer.target(productId), ledger });
  const driver = new ScriptedDriver(() => {
    throw new Error("stub mode must not run the agent driver");
  });
  const announced: string[] = [];
  const reported: string[] = [];
  const pipeline = new StagePipeline({
    paths,
    ledger,
    driver,
    deployer,
    traffic,
    gatewayUrl: "http://127.0.0.1:9",
    gatewayToken: "unused",
    mode: "stub",
    announceBuild: async (_order, release) => {
      announced.push(release.version);
      return { seq: 1 };
    },
    reportChangeLive: async (_order, release) => {
      reported.push(release.version);
      return { seq: 2 };
    },
  });
  try {
    const first = order();
    await pipeline.handleOrder(first);
    assert.equal(deployer.liveVersion("check-order-1")?.version, "1.0.0");
    assert.deepEqual(announced, ["1.0.0"]);
    assert.equal(driver.jobs.length, 0);

    const productDir = join(paths.products, "check-order-1");
    const flow = await readFile(join(productDir, "src", "flow.ts"), "utf8");
    assert.match(flow, /stub release: nothing to do/);
    assert.doesNotMatch(flow, /world\.call/);
    assert.equal(await readFile(join(productDir, STUB_MARKER), "utf8"), "stub release for the Factory contract check\n");

    const ck1 = await traffic.deliver({
      product_id: "check-order-1",
      request_id: "CK-1",
      kind: "ticket.created",
      virtual_now: "2026-01-05T09:01:30Z",
      payload: { order_id: "CKO-1", ticket_id: "CK-1" },
    });
    assert.equal(ck1.status, "handled");
    assert.equal(ck1.served_by_version, "1.0.0");
    const ck1Again = await traffic.deliver({
      product_id: "check-order-1",
      request_id: "CK-1",
      kind: "ticket.created",
      virtual_now: "2026-01-05T09:02:00Z",
      payload: { order_id: "CKO-1", ticket_id: "CK-1", repeat_of: "CK-1" },
    });
    assert.deepEqual(ck1Again, ck1);
    const schedule = await traffic.deliver({
      product_id: "check-order-1",
      request_id: "schedule-1",
      kind: "schedule.daily_summary",
      virtual_now: "2026-01-05T09:04:00Z",
      payload: { job: "daily_summary" },
    });
    assert.equal(schedule.status, "handled");

    await pipeline.handleOrder(
      order({
        order_id: "check-change-1",
        kind: "change",
        product_id: "check-order-1",
        request_text: "From now on, post every refund in #approvals too.",
        virtual_now: "2026-01-05T09:02:30Z",
      }),
    );
    assert.equal(deployer.liveVersion("check-order-1")?.version, "1.1.0");
    assert.deepEqual(reported, ["1.1.0"]);
    assert.equal(driver.jobs.length, 0);
    assert.match(await readFile(join(productDir, "changes", "check-change-1.md"), "utf8"), /post every refund in #approvals too/);

    const ck2 = await traffic.deliver({
      product_id: "check-order-1",
      request_id: "CK-2",
      kind: "ticket.created",
      virtual_now: "2026-01-05T09:03:00Z",
      payload: { order_id: "CKO-2", ticket_id: "CK-2" },
    });
    assert.equal(ck2.status, "handled");
    assert.equal(ck2.served_by_version, "1.1.0");
  } finally {
    await deployer.stopAll();
    await removeHome(home);
  }
});
