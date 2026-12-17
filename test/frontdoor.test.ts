import { test } from "node:test";
import { strict as assert } from "node:assert";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { setTimeout as delay } from "node:timers/promises";
import { Frontdoor, frontdoorContext } from "../src/frontdoor/frontdoor.js";
import { startFrontdoorHttp } from "../src/frontdoor/mcpServer.js";
import { OrderStore, type Order } from "../src/frontdoor/orders.js";
import type { DeliverInput, DeliverOutput } from "../src/frontdoor/schemas.js";
import { removeHome, tempHome } from "./helpers.js";

const world = { mcp_url: "http://127.0.0.1:9/mcp", factory_token: "f", app_token: "a", webhook_secret: "whsec_x" };

function submitInput(orderId = "order-1", kind: "new_product" | "change" = "new_product") {
  return {
    order_id: orderId,
    run_id: "run-1",
    kind,
    client_name: "Maple Library",
    request_text: "Build a loans desk.",
    world,
    virtual_now: "2026-12-14T09:00:00Z",
  };
}

test("submit_order answers at once and identically on a repeat; order_status reports the state; deliver is passed on", async () => {
  const { home, paths } = await tempHome();
  try {
    const orders = new OrderStore(paths.state);
    await orders.open();
    const seen: Order[] = [];
    const deliveries: DeliverInput[] = [];
    const frontdoor = new Frontdoor({
      orders,
      onOrder: (order) => {
        seen.push(order);
        orders.update(order.order_id, { state: "building", stage: "plan", note: "planned" });
      },
      deliver: async (input): Promise<DeliverOutput> => {
        deliveries.push(input);
        return { request_id: input.request_id, status: "handled", served_by_version: "1.0.0", summary: "ok" };
      },
    });
    const describe = await frontdoor.callTool("describe", {}) as Record<string, unknown>;
    assert.equal(describe.contract_version, "1");
    assert.deepEqual(describe.models, ["deepseek-flash"]);
    assert.equal(typeof describe.name, "string");
    assert.equal(typeof describe.version, "string");

    const first = await frontdoor.callTool("submit_order", submitInput());
    const second = await frontdoor.callTool("submit_order", { ...submitInput(), message: "a different message" });
    assert.deepEqual(first, { accepted: true, product_id: "order-1" });
    assert.deepEqual(second, first);
    await delay(30);
    assert.equal(seen.length, 1, "the order runs once");
    const status = await frontdoor.callTool("order_status", { order_id: "order-1" }) as Record<string, unknown>;
    assert.equal(status.state, "building");
    assert.equal(status.stage, "plan");
    assert.deepEqual(await frontdoor.callTool("order_status", { order_id: "unknown" }), { state: "failed", note: "unknown order_id" });

    const delivered = await frontdoor.callTool("deliver", { product_id: "order-1", request_id: "r1", kind: "loan.event", virtual_now: "2026-12-14T09:00:00Z", payload: { a: 1 } });
    assert.deepEqual(delivered, { request_id: "r1", status: "handled", served_by_version: "1.0.0", summary: "ok" });
    assert.equal(deliveries.length, 1);
    await assert.rejects(() => frontdoor.callTool("deliver", { product_id: "order-1" }), /request_id|kind|virtual_now/);
    await assert.rejects(() => frontdoor.callTool("no_such_tool", {}), /unknown tool/);
  } finally {
    await removeHome(home);
  }
});

test("a signed webhook-id's tool result is produced once and repeated without running the handler again", async () => {
  const { home, paths } = await tempHome();
  try {
    const orders = new OrderStore(paths.state);
    await orders.open();
    let delivers = 0;
    const frontdoor = new Frontdoor({
      orders,
      onOrder: () => undefined,
      deliver: async (input) => {
        delivers++;
        return { request_id: input.request_id, status: "handled", served_by_version: "1.0.0", summary: "done" };
      },
    });
    const args = { product_id: "p1", request_id: "r9", kind: "loan.event", virtual_now: "2026-12-14T09:00:00Z", payload: {} };
    const one = await frontdoorContext.run({ webhookId: "wh-1" }, () => frontdoor.callTool("deliver", args));
    const two = await frontdoorContext.run({ webhookId: "wh-1" }, () => frontdoor.callTool("deliver", args));
    assert.deepEqual(two, one);
    assert.equal(delivers, 1);
  } finally {
    await removeHome(home);
  }
});

test("the MCP HTTP server lists the four contract tools and calls describe over Streamable HTTP; a signed server refuses unsigned calls", async () => {
  const { home, paths } = await tempHome();
  const orders = new OrderStore(paths.state);
  await orders.open();
  const frontdoor = new Frontdoor({ orders, onOrder: () => undefined, deliver: async (input) => ({ request_id: input.request_id, status: "rejected", summary: "none" }) });
  const open = await startFrontdoorHttp({ frontdoor, port: 0 });
  const signed = await startFrontdoorHttp({ frontdoor, port: 0, secret: `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}` });
  try {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(open.url)));
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map((tool) => tool.name).sort(), ["deliver", "describe", "order_status", "submit_order"]);
    const described = await client.callTool({ name: "describe", arguments: {} });
    assert.equal((described.structuredContent as Record<string, unknown>).contract_version, "1");
    await client.close();

    const health = await fetch(open.url.replace(/\/mcp$/, "/health"));
    assert.deepEqual(await health.json(), { ok: true, version: "0.1.0" });
    const unsigned = await fetch(signed.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) });
    assert.equal(unsigned.status, 401);
  } finally {
    await open.close();
    await signed.close();
    await removeHome(home);
  }
});
