import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findMoneyMentions, moneyToMinor, parseMajorMoney } from "../templates/app-kit/src/money.js";
import { Journal } from "../templates/app-kit/src/journal.js";
import { isTransientWorldError, readBoolean, readInteger, readString, unwrapRecord, WorldError } from "../templates/app-kit/src/world.js";

test("money helpers parse integer minor units, decimal major strings and customer text", () => {
  assert.equal(moneyToMinor(5900), 5900);
  assert.equal(moneyToMinor("5900"), 5900);
  assert.equal(moneyToMinor("12.50"), 1250);
  assert.equal(moneyToMinor(12.5), 1250);
  assert.equal(moneyToMinor("€20.00"), 2000);
  assert.equal(moneyToMinor("12.50", "major"), 1250);
  assert.equal(moneyToMinor("5900", "minor"), 5900);
  assert.equal(moneyToMinor("12.50", "minor"), undefined);
  assert.equal(moneyToMinor(12.5, "minor"), undefined);
  assert.equal(parseMajorMoney("$5"), 500);
  assert.equal(moneyToMinor("not money"), undefined);
  assert.equal(moneyToMinor(0), undefined);

  const mentions = findMoneyMentions("Refund 5.00 on order A-2, 3 x 12.50, sent 2026-03-09");
  assert.deepEqual(mentions.map((mention) => mention.minor), [500, 1250]);
});

test("unwrapRecord keeps real top-level fields when the nested record has blanks, and fills missing fields from it", () => {
  const merged = unwrapRecord(
    {
      text: "Please send my next box to my new address.",
      ticket: { id: "LR-1", customer: "cust-LR1", order_id: "LRO-1", kind: "address", text: "", status: "open" },
    },
    ["ticket", "order"],
  )!;
  assert.equal(merged.text, "Please send my next box to my new address.");
  assert.equal(merged.id, "LR-1");
  assert.equal(merged.order_id, "LRO-1");
  assert.equal(merged.customer, "cust-LR1");

  const order = unwrapRecord({ order: { tz: "Europe/Dublin", total: 2237, customer: "cust-LR1" } }, ["order"])!;
  assert.equal(order.tz, "Europe/Dublin");
  assert.equal(order.total, 2237);
  assert.equal(order.customer, "cust-LR1");

  assert.equal(readBoolean({}, ["shipping_refunded"]), false);
  assert.equal(readBoolean({ shipping_refunded: true }, ["shipping_refunded"]), true);
  assert.equal(readString({ order_id: "O-1005" }, ["order_id", "orderId"]), "O-1005");
  assert.equal(readInteger({ amount: "500" }, ["amount"]), 500);
  assert.equal(readInteger({}, ["amount"]), undefined);
});

test("the kit journal writes concurrently to the same record without temp-file collisions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kit-journal-race-"));
  try {
    const journal = new Journal(dir);
    await Promise.all(Array.from({ length: 40 }, (_, index) => journal.write("day", "2026-12-14-summary", { index })));
    const stored = await journal.read<{ index: number }>("day", "2026-12-14-summary");
    assert.equal(typeof stored?.index, "number");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("world transient classification retries brownouts but not business refusals or expired tokens", () => {
  assert.equal(isTransientWorldError(new WorldError("world_unavailable", "the client's world did not answer recently; retry shortly")), true);
  assert.equal(isTransientWorldError(new WorldError("service_unavailable", "server is busy")), true);
  assert.equal(isTransientWorldError(new WorldError("tool_error", "the call failed; try again or ask an operator")), true);
  assert.equal(isTransientWorldError(new WorldError("timeout", "MCP error -32001: Request timed out")), true);
  assert.equal(isTransientWorldError(new WorldError("unauthenticated", "the run token is expired, revoked or invalid")), false);
  assert.equal(isTransientWorldError(new WorldError("channel_unknown", "channel_unknown")), false);
  assert.equal(isTransientWorldError(new WorldError("exceeds_remaining", "exceeds_remaining")), false);
  assert.equal(isTransientWorldError(new WorldError("ticket_merged", "ticket_merged")), false);
});
