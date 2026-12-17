import { test } from "node:test";
import { strict as assert } from "node:assert";
import { Frontdoor } from "../src/frontdoor/frontdoor.js";
import { OrderStore } from "../src/frontdoor/orders.js";
import { RelayAdapter, extractCall, extractItems } from "../src/relay/adapter.js";
import { removeHome, tempHome } from "./helpers.js";

test("relay items are extracted from every envelope shape and call items name their tool and args", () => {
  assert.deepEqual(extractItems({ items: [{ message_id: "a" }, { message_id: "b" }] }).map((item) => item.message_id), ["a", "b"]);
  assert.deepEqual(extractItems({ message_id: "c", kind: "call" }).map((item) => item.message_id), ["c"]);
  assert.deepEqual(extractItems({ item: { message_id: "d" } }).map((item) => item.message_id), ["d"]);
  assert.deepEqual(extractItems(null), []);
  assert.deepEqual(extractCall({ tool: "deliver", arguments: { product_id: "p" } }), { tool: "deliver", args: { product_id: "p" } });
  assert.deepEqual(extractCall({ name: "submit_order", params: { order_id: "o" } }), { tool: "submit_order", args: { order_id: "o" } });
  assert.deepEqual(extractCall({ call: { method: "order_status", input: { order_id: "o" } } }), { tool: "order_status", args: { order_id: "o" } });
  assert.throws(() => extractCall({ kind: "call" }), /names no tool/);
});

test("a call item is acknowledged, dispatched to the front door and answered by endpoint_reply", async () => {
  const { home, paths } = await tempHome();
  try {
    const orders = new OrderStore(paths.state);
    await orders.open();
    const frontdoor = new Frontdoor({ orders, onOrder: () => undefined, deliver: async (input) => ({ request_id: input.request_id, status: "handled", served_by_version: "1.0.0", summary: "ok" }) });
    const adapter = new RelayAdapter({ url: "http://127.0.0.1:9/relay", key: "k", frontdoor, webhookTarget: () => undefined });
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    (adapter as unknown as { connection: unknown }).connection = {
      tools: () => ["endpoint_inbox_ack", "endpoint_reply"],
      async call(name: string, args: Record<string, unknown>) {
        calls.push({ name, args });
        return { accepted: true };
      },
    };
    await adapter.handleItem({ message_id: "m1", kind: "call", tool: "order_status", args: { order_id: "missing" } });
    assert.ok(calls.some((call) => call.name === "endpoint_inbox_ack" && call.args.message_id === "m1"));
    const reply = calls.find((call) => call.name === "endpoint_reply")!;
    assert.equal(reply.args.message_id, "m1");
    assert.deepEqual(reply.args.output, { state: "failed", note: "unknown order_id" });

    calls.length = 0;
    await adapter.handleItem({ message_id: "m2", kind: "call", tool: "not_a_tool", args: {} });
    const errorReply = calls.find((call) => call.name === "endpoint_reply")!;
    assert.match(JSON.stringify(errorReply.args), /unknown_tool|no tool named/);
    assert.equal(errorReply.args.output, undefined);

    calls.length = 0;
    await adapter.handleItem({ message_id: "m3", kind: "deliver", args: {} });
    assert.match(JSON.stringify(calls.find((call) => call.name === "endpoint_reply")!.args), /unknown relay item kind/);

    // A webhook for a product without a live version names no target rather than throwing.
    calls.length = 0;
    await adapter.handleItem({ message_id: "m4", kind: "webhook", type: "approval.decided", data: {} });
    assert.match(JSON.stringify(calls.find((call) => call.name === "endpoint_reply")!.args), /no live version/);
  } finally {
    await removeHome(home);
  }
});
