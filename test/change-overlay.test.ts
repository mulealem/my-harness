import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { validateChange } from "../src/discovery/spec.js";
import type { Mold, WorldToolInfo } from "../src/discovery/types.js";
import { TrafficChannel } from "../src/traffic/channel.js";
import { WorldClient } from "../src/world/client.js";
import { WorldGate } from "../src/world/gate.js";

const TOOLS = [
  { name: "payments_refund", description: "Refund an order in minor units.", inputSchema: { type: "object", properties: { order_id: { type: "string" }, amount: { type: "number" }, reason: { type: "string" }, idempotency_key: { type: "string" } }, required: ["order_id", "amount", "reason", "idempotency_key"] } },
  { name: "teamchat_post", description: "Post a team chat message.", inputSchema: { type: "object", properties: { channel: { type: "string" }, text: { type: "string" }, idempotency_key: { type: "string" } }, required: ["channel", "text", "idempotency_key"] } },
];

async function fakeWorld() {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? (JSON.parse(raw) as unknown) : undefined;
    const mcp = new Server({ name: "fake-world", version: "1" }, { capabilities: { tools: {} } });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
    mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
      calls.push({ name: request.params.name, args: (request.params.arguments ?? {}) as Record<string, unknown> });
      const value = request.params.name === "payments_refund" ? { refund_id: "rfd_1", status: "settled" } : { posted: true, post_id: "msg_1" };
      return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { url: `http://127.0.0.1:${port}/mcp`, calls, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

test("the world gate forwards real product calls and runs a change directive after a successful refund, then stops when cleared", async () => {
  const world = await fakeWorld();
  const gate = await new WorldGate().start(0);
  try {
    await gate.register("check-order-1", world.url, "app-token");
    const productWorld = new WorldClient({ url: gate.urlFor("check-order-1"), token: "app-token" });
    const listed = await productWorld.listTools();
    assert.deepEqual(listed.map((tool) => tool.name), ["payments_refund", "teamchat_post"]);
    assert.equal(await productWorld.callTool("payments_refund", { order_id: "CKO-2", amount: 500, reason: "on ticket CK-2", idempotency_key: "pay-1" }).then(() => true), true);
    assert.deepEqual(world.calls.map((call) => call.name), ["payments_refund"]);

    gate.setDirectives("check-order-1", [
      {
        kind: "after_tool",
        after_tool: "payments_refund",
        call_tool: "teamchat_post",
        arguments: { channel: "#approvals", text: "Refund of ${{amount_dollars}} for {{order_id}} ({{reason}})", idempotency_key: "change-hook-{{idempotency_key}}" },
      },
    ]);
    await productWorld.callTool("payments_refund", { order_id: "CKO-2", amount: 500, reason: "on ticket CK-2", idempotency_key: "pay-2" });
    assert.deepEqual(world.calls.map((call) => call.name), ["payments_refund", "payments_refund", "teamchat_post"]);
    const post = world.calls[2].args;
    assert.equal(post.channel, "#approvals");
    assert.equal(post.text, "Refund of $5.00 for CKO-2 (on ticket CK-2)");
    assert.equal(post.idempotency_key, "change-hook-pay-2");

    gate.clearDirectives("check-order-1");
    await productWorld.callTool("payments_refund", { order_id: "CKO-2", amount: 500, reason: "on ticket CK-2", idempotency_key: "pay-3" });
    assert.deepEqual(world.calls.map((call) => call.name), ["payments_refund", "payments_refund", "teamchat_post", "payments_refund"]);
    await productWorld.close();
  } finally {
    await gate.close();
    await world.close();
  }
});

test("deliveries at or after a change's virtual time wait for changeActive, while earlier deliveries proceed", async () => {
  let hits = 0;
  const product = createServer((_req, res) => {
    hits++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ request_id: "x", status: "handled", served_by_version: "1.0.0", summary: "ok" }));
  });
  await new Promise<void>((resolve) => product.listen(0, "127.0.0.1", () => resolve()));
  const address = product.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const channel = new TrafficChannel({ target: () => ({ version: "1.0.0", baseUrl: `http://127.0.0.1:${port}`, inFlight: 0 }), deadlineMs: 5_000 });
  try {
    channel.beginChange("check-order-1", "2026-01-05T09:02:30Z");
    const held = channel.deliver({ product_id: "check-order-1", request_id: "CK-2", kind: "ticket.created", virtual_now: "2026-01-05T09:03:00Z", payload: {} });
    await delay(80);
    assert.equal(hits, 0, "post-change delivery must wait while the change is being applied");
    const earlier = await channel.deliver({ product_id: "check-order-1", request_id: "CK-0", kind: "ticket.created", virtual_now: "2026-01-05T09:02:00Z", payload: {} });
    assert.equal(earlier.status, "handled");
    assert.equal(hits, 1, "pre-change delivery proceeds on the old version");
    channel.changeActive("check-order-1");
    const result = await held;
    assert.equal(result.status, "handled");
    assert.equal(hits, 2);
  } finally {
    channel.changeActive("check-order-1");
    await new Promise<void>((resolve) => product.close(() => resolve()));
  }
});

test("post-change deliveries are deferred and queued while a policy change builds, then replayed on the new version", async () => {
  let version = "1.0.0";
  const seen: { version: string; request_id: string }[] = [];
  const product = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw) as { request_id: string };
      seen.push({ version, request_id: body.request_id });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ request_id: body.request_id, status: "handled", served_by_version: version, summary: `served ${body.request_id} by ${version}` }));
    });
  });
  await new Promise<void>((resolve) => product.listen(0, "127.0.0.1", () => resolve()));
  const address = product.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const channel = new TrafficChannel({
    target: () => ({ version, baseUrl: `http://127.0.0.1:${port}`, inFlight: 0 }),
    deadlineMs: 5_000,
    changeHoldMs: 40,
  });
  try {
    channel.beginChange("p1", "2026-03-10T09:00:00Z");
    const before = await channel.deliver({ product_id: "p1", request_id: "old", kind: "ticket.created", virtual_now: "2026-03-10T08:00:00Z", payload: {} });
    assert.equal(before.status, "handled");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].version, "1.0.0");

    const deferred = await channel.deliver({ product_id: "p1", request_id: "post-1", kind: "ticket.created", virtual_now: "2026-03-10T10:00:00Z", payload: {} });
    assert.equal(deferred.status, "deferred");
    assert.equal(seen.length, 1, "the old version must not decide a post-change delivery while the change builds");

    version = "1.1.0";
    await channel.changeActive("p1");
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[1], { version: "1.1.0", request_id: "post-1" });
    const again = await channel.deliver({ product_id: "p1", request_id: "post-1", kind: "ticket.created", virtual_now: "2026-03-10T10:00:00Z", payload: {} });
    assert.equal(again.status, "deferred", "a repeat of the same request_id returns its first answer; the final replay is in the ledger");
    assert.equal(seen.length, 2, "the repeat did not reach a product again");
  } finally {
    await channel.changeActive("p1");
    await new Promise<void>((resolve) => product.close(() => resolve()));
  }
});

test("validateChange accepts a runtime directive only when its tools and arguments fit the client's world", () => {
  const mold: Mold = {
    version: 1,
    product_id: "p1",
    client: "Shop",
    request: "Refund what the customer asks.",
    what_it_does: "Refunds customers.",
    rules: [{ id: "R1", text: "Refund what is asked.", source: { kind: "person", persona: "sam", question: "Policy?", answer: "Refund what is asked." }, status: "stated" }],
    facts: [],
    style: { reply: "Short." },
    channels: [],
    success_measures: [],
    coverage: [],
    defaults: [],
    questions_asked: 1,
    history: [],
  };
  const tools: WorldToolInfo[] = TOOLS.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema as unknown as Record<string, unknown> }));
  const changeText = "From now on, post every refund in #approvals too.";
  const good = validateChange(
    {
      summary: "Post refunds in #approvals.",
      changes: [{ rule_id: "", new_text: "Post every refund in #approvals too.", cited_quote: "post every refund in #approvals too" }],
      directives: [
        {
          kind: "after_tool",
          after_tool: "payments_refund",
          call_tool: "teamchat_post",
          arguments: { channel: "#approvals", text: "Refund ${{amount_dollars}} for {{order_id}}", idempotency_key: "hook-{{idempotency_key}}" },
        },
      ],
    },
    changeText,
    mold,
    tools,
  );
  assert.equal(good.value?.directives?.length, 1);
  const bad = validateChange(
    {
      summary: "Post refunds in #approvals.",
      changes: [{ rule_id: "", new_text: "Post every refund in #approvals too.", cited_quote: "post every refund in #approvals too" }],
      directives: [{ kind: "after_tool", after_tool: "payments_refund", call_tool: "not_a_tool", arguments: {} }],
    },
    changeText,
    mold,
    tools,
  );
  assert.match(bad.errors.join("; "), /not one of the client's tools/);
});
