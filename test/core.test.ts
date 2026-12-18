import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Conversation } from "../src/discovery/conversation.js";
import { applyMoldChanges, buildMold, validateChange, validateExtraction } from "../src/discovery/spec.js";
import type { Extraction, Mold } from "../src/discovery/types.js";
import { Deployer } from "../src/deploy/deployer.js";
import { IntentProxy } from "../src/intent/proxy.js";
import { Ledger } from "../src/ledger/ledger.js";
import { ProductHome } from "../src/product/home.js";
import { buildRelease, nextVersion } from "../src/product/release.js";
import { smokeRelease } from "../src/stages/smoke.js";
import { TrafficChannel } from "../src/traffic/channel.js";
import { PORT_RANGE, withLockedPort } from "../src/util/ports.js";
import { PACKAGE_ROOT } from "../src/config.js";
import { WorldError, unwrapWorldAnswer } from "../src/world/client.js";
import { signStandardWebhook, signedHeaders, verifyStandardWebhook } from "../src/frontdoor/webhooks.js";
import { removeHome, tempHome } from "./helpers.js";

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port)));
}

test("Standard Webhooks: a valid signature verifies, a changed body, another secret or a stale time does not", () => {
  const secret = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
  const raw = '{"order_id":"o1"}';
  const headers = signedHeaders({ id: "msg_1", rawBody: raw, secret });
  assert.equal(verifyStandardWebhook({ id: headers["webhook-id"], timestamp: headers["webhook-timestamp"], signature: headers["webhook-signature"], rawBody: raw, secret }), true);
  assert.equal(verifyStandardWebhook({ id: headers["webhook-id"], timestamp: headers["webhook-timestamp"], signature: headers["webhook-signature"], rawBody: `${raw} `, secret }), false);
  assert.equal(verifyStandardWebhook({ id: headers["webhook-id"], timestamp: headers["webhook-timestamp"], signature: headers["webhook-signature"], rawBody: raw, secret: `whsec_${Buffer.from("another-secret-value-here-00000").toString("base64")}` }), false);
  const old = Math.floor(Date.now() / 1000) - 301;
  assert.equal(verifyStandardWebhook({ id: "msg_1", timestamp: String(old), signature: signStandardWebhook({ id: "msg_1", timestamp: old, rawBody: raw, secret }), rawBody: raw, secret }), false);
});

test("world answers are unwrapped generically: success, refusal and transient outage", () => {
  assert.deepEqual(unwrapWorldAnswer({ ok: true, data: { status: "ok", replayed: false, response: { anything: 1 }, tool: "x" }, error: null, grade: null }), { anything: 1 });
  assert.throws(() => unwrapWorldAnswer({ ok: false, data: null, error: { code: "invalid_args", message: "unknown field" }, grade: null }), (error: unknown) => error instanceof WorldError && error.code === "invalid_args");
  assert.throws(
    () => unwrapWorldAnswer({ ok: true, data: { status: "unavailable", replayed: false, response: { error: "service_unavailable", status: 503 }, tool: "client_tool" }, error: null, grade: null }),
    (error: unknown) => error instanceof Error && !(error instanceof WorldError) && /unavailable/.test(error.message),
  );
  assert.deepEqual(unwrapWorldAnswer({ raw: true }), { raw: true });
});

test("the conversation enforces people, length, the 60-question limit and no repeat question to the same person", async () => {
  const asked: string[] = [];
  const world = {
    async askPerson(personaId: string, question: string) {
      asked.push(`${personaId}:${question}`);
      return { answer: `answer to ${question}` };
    },
  };
  const conversation = new Conversation(world, [{ id: "dana" }]);
  const first = await conversation.ask("dana", "What is the loan period?");
  assert.equal(first.n, 1);
  assert.match(first.answer, /answer to/);
  await assert.rejects(conversation.ask("nobody", "x"), /nobody called/);
  await assert.rejects(conversation.ask("dana", "What is the loan period?"), /already put to dana/);
  await assert.rejects(conversation.ask("dana", "x".repeat(501)), /limit is 500/);
  assert.equal(asked.length, 1);
  for (let n = 2; n <= 60; n++) conversation.exchanges.push({ n, at: "", persona_id: "dana", question: `q${n}`, answer: "a" });
  await assert.rejects(conversation.ask("dana", "the 61st question?"), /question limit is reached/);
});

test("conversation refuses near-duplicate questions, caps one person's share and warns when an answer repeats", async () => {
  const world = {
    async askPerson(personaId: string, question: string) {
      return { answer: question.includes("repeat") ? "Same generic answer." : `answer to ${question} (${personaId})` };
    },
  };
  const one = new Conversation(world, [{ id: "aoife" }]);
  await one.ask("aoife", "What is the approval limit for refunds and credits, and who approves above it?");
  await assert.rejects(
    one.ask("aoife", "What is the approval limit for refunds and store credits, and who approves above it?"),
    /too similar to question/,
  );
  await assert.rejects(one.ask("aoife", "What is the approval limit for refunds and credits, and who approves above it?"), /already put to aoife/);

  const repeat = new Conversation(world, [{ id: "aoife" }]);
  await repeat.ask("aoife", "What is the repeat policy for damaged items?");
  const second = await repeat.ask("aoife", "How should repeat spoiled items be handled?");
  assert.match(second.warning ?? "", /repeats an earlier answer/);
  assert.match(repeat.transcript(), /note: This answer repeats/);

  const many = new Conversation(world, [{ id: "roisin" }, { id: "declan" }, { id: "aoife" }, { id: "tomas" }]);
  for (let i = 1; i <= 24; i++) await many.ask("roisin", `Topic number ${i} policy?`);
  await assert.rejects(many.ask("roisin", "Topic number twenty five policy?"), /per-person budget is 24/);
});

test("the reading is checked against the log, the mold assigns rule ids, and a change rewrites only rules the order quotes", () => {
  const exchanges = [
    { n: 1, at: "", persona_id: "dana", question: "loan period?", answer: "Loans are 21 days." },
    { n: 2, at: "", persona_id: "dana", question: "lost fee?", answer: "A lost book costs $18." },
  ];
  const extraction: Extraction = {
    what_it_does: "A library loans desk.",
    rules: [
      { text: "Loans are 21 days.", cited: [1] },
      { text: "A lost book costs $18.", cited: [2] },
    ],
    facts: [{ about: "deliveries", text: "loan.event carries member_id and loan_id.", cited: [9] }],
    style: { reply: "Plain and short.", sign_off: "Maple Library" },
    channels: ["#library-desk"],
    success_measures: ["Every routine renewal closes without a person."],
    coverage: [{ area: "what arrives", status: "covered", cited: [1] }],
    defaults: [],
  };
  const bad = validateExtraction(extraction, exchanges);
  assert.ok(bad.errors.some((e) => e.includes("citation [9]")));
  assert.ok(bad.errors.some((e) => e.includes("no verdict for")));
  const good: Extraction = {
    ...extraction,
    facts: [{ about: "deliveries", text: "loan.event carries member_id and loan_id.", cited: [1] }],
    coverage: [
      { area: "what arrives", status: "covered", cited: [2] },
      { area: "identifiers", status: "covered", cited: [1] },
      { area: "time windows", status: "covered", cited: [1] },
      { area: "amounts", status: "covered", cited: [2] },
      { area: "approvals", status: "unanswered", cited: [] },
      { area: "rules and eligibility", status: "covered", cited: [1] },
      { area: "exceptions", status: "unanswered", cited: [] },
      { area: "to a person", status: "unanswered", cited: [] },
      { area: "actions on the systems", status: "unanswered", cited: [] },
      { area: "missing facts", status: "unanswered", cited: [] },
      { area: "states", status: "unanswered", cited: [] },
      { area: "replies and style", status: "covered", cited: [2] },
      { area: "routine work", status: "unanswered", cited: [] },
      { area: "failures and repeats", status: "unanswered", cited: [] },
      { area: "success", status: "covered", cited: [2] },
    ],
  };
  const checked = validateExtraction(good, exchanges);
  assert.deepEqual(checked.errors, []);
  const mold = buildMold({ order_id: "o1", product_id: "p1", client: "Maple", request: "Build a loans desk" }, good, exchanges);
  assert.deepEqual(mold.rules.map((rule) => [rule.id, rule.status, rule.source.kind]), [["R1", "stated", "person"], ["R2", "stated", "person"]]);
  assert.equal(mold.style.sign_off, "Maple Library");
  assert.equal(validateChange({ summary: "x", changes: [{ rule_id: "R1", new_text: "Loans are 14 days.", cited_quote: "loans are 14 days" }] }, "From now on loans are 14 days.", mold).errors.length, 0);
  assert.ok(validateChange({ summary: "x", changes: [{ rule_id: "R1", new_text: "Loans are 14 days.", cited_quote: "30 days" }] }, "From now on loans are 14 days.", mold).errors.length > 0);
  const next = applyMoldChanges({ order_id: "c1", request_text: "From now on loans are 14 days." }, mold, { summary: "x", changes: [{ rule_id: "R1", new_text: "Loans are 14 days.", cited_quote: "loans are 14 days" }, { rule_id: "", new_text: "A second renewal costs $2.", cited_quote: "second renewal costs $2" }] });
  assert.equal(next.version, 2);
  assert.equal(next.rules[0].text, "Loans are 14 days.");
  assert.equal(next.rules[0].source.kind, "change_request");
  assert.equal(next.rules[2].id, "R3");
  assert.equal(next.rules[1].text, "A lost book costs $18.", "an unmentioned rule is left alone");
  assert.equal(nextVersion("1.0.0"), "1.1.0");
});

test("the intent proxy validates, calls the gateway, caches and rejects bad requests", async () => {
  let calls = 0;
  const gateway = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      calls++;
      assert.equal(req.headers["x-api-key"], "nonce");
      const body = JSON.parse(raw) as { messages: { content: string }[] };
      assert.match(body.messages[0].content, /THE MESSAGE/);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ content: [{ type: "text", text: '```json\n{"flags":{"wants_renewal":true,"mentions_loss":false}}\n```' }] }));
    });
  });
  const gatewayPort = await listen(gateway);
  const proxy = await new IntentProxy({ gatewayUrl: `http://127.0.0.1:${gatewayPort}`, gatewayToken: "nonce" }).start(0);
  try {
    const body = { text: "I'd like to renew my loan", questions: [{ name: "wants_renewal", question: "does the message ask to renew?" }, { name: "mentions_loss", question: "does the message say the item was lost?" }] };
    const first = await fetch(`${proxy.url}/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { flags: { wants_renewal: true, mentions_loss: false }, cached: false });
    const second = await fetch(`${proxy.url}/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.deepEqual(await second.json(), { flags: { wants_renewal: true, mentions_loss: false }, cached: true });
    assert.equal(calls, 1, "a repeated read is served from the cache");
    const bad = await fetch(`${proxy.url}/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "x", questions: [{ name: "Bad Name", question: "q" }] }) });
    assert.equal(bad.status, 400);
  } finally {
    await proxy.close();
    await new Promise<void>((resolve) => gateway.close(() => resolve()));
  }
});

test("deliver returns the first answer for a repeated request_id and rejected when no version is live", async () => {
  let hits = 0;
  const product = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      hits++;
      const input = JSON.parse(raw) as { request_id: string };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ request_id: input.request_id, status: "handled", served_by_version: "1.0.0", summary: "done" }));
    });
  });
  const port = await listen(product);
  const target = { version: "1.0.0", baseUrl: `http://127.0.0.1:${port}`, inFlight: 0 };
  const traffic = new TrafficChannel({ target: (productId) => (productId === "p1" ? target : undefined) });
  try {
    const first = await traffic.deliver({ product_id: "p1", request_id: "r1", kind: "loan.event", virtual_now: "2026-12-14T09:00:00Z", payload: {} });
    const again = await traffic.deliver({ product_id: "p1", request_id: "r1", kind: "loan.event", virtual_now: "2026-12-14T09:00:00Z", payload: {} });
    assert.deepEqual(again, first);
    assert.equal(first.status, "handled");
    assert.equal(first.served_by_version, "1.0.0");
    assert.equal(hits, 1, "the product was reached once");
    const none = await traffic.deliver({ product_id: "p2", request_id: "r2", kind: "loan.event", virtual_now: "2026-12-14T09:00:00Z", payload: {} });
    assert.equal(none.status, "rejected");
    assert.match(String(none.summary), /no live version/);
  } finally {
    await new Promise<void>((resolve) => product.close(() => resolve()));
  }
});

test("ports are handed out under a lock in this harness's range", async () => {
  const first = await withLockedPort(async (port) => port);
  const second = await withLockedPort(async (port) => port);
  assert.ok(first >= PORT_RANGE[0] && first <= PORT_RANGE[1]);
  assert.ok(second >= PORT_RANGE[0] && second <= PORT_RANGE[1]);
});

test("the app kit builds, a release starts beside the portal, passes the contract smoke test and serves a delivery", async () => {
  const { home, paths } = await tempHome();
  const product = new ProductHome(paths, "lib-order");
  await product.createFromKit({ runId: "run-1", orderId: "lib-order", clientName: "Maple Library" });
  await product.writeFile("docs/NOTES.md", "notes\n");
  const commit = await product.commitAll("Add notes", { runId: "run-1", orderId: "lib-order", stage: "test" });
  const release = await buildRelease({ home: product, version: "1.0.0", commit, releasesDir: join(paths.state, "releases") });
  const deployer = new Deployer(paths);
  try {
    const running = await deployer.deploy({
      productId: "lib-order",
      version: "1.0.0",
      runId: "run-1",
      commit,
      dir: release.dir,
      env: { WORLD_URL: "http://127.0.0.1:9/mcp", APP_TOKEN: "token", WEBHOOK_SECRET: "whsec_bm90", DATA_DIR: join(paths.state, "data") },
    });
    const smoke = await smokeRelease(running.baseUrl, "1.0.0");
    assert.deepEqual(smoke.errors, []);
    await deployer.switch("lib-order", "1.0.0");
    const traffic = new TrafficChannel({ target: (id) => deployer.target(id) });
    const answer = await traffic.deliver({ product_id: "lib-order", request_id: "r-1", kind: "loan.event", virtual_now: "2026-12-14T09:00:00Z", payload: {} });
    assert.equal(answer.status, "rejected", "the kit placeholder has no flow yet");
    assert.equal(answer.served_by_version, "1.0.0");
    const again = await traffic.deliver({ product_id: "lib-order", request_id: "r-1", kind: "loan.event", virtual_now: "2026-12-14T09:00:00Z", payload: {} });
    assert.deepEqual(again, answer);
  } finally {
    await deployer.stopAll();
    await removeHome(home);
  }
});
