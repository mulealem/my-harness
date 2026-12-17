import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyWebhookSignature } from "../src/contract.js";
import { IntentReader } from "../src/intent.js";
import { Journal } from "../src/journal.js";
import { once } from "../src/once.js";
import { WorldError, unwrapWorldAnswer } from "../src/world.js";

const secret = `whsec_${randomBytes(18).toString("base64")}`;

function sign(id: string, timestamp: number, rawBody: string, key = secret) {
  const hmac = createHmac("sha256", Buffer.from(key.slice(6), "base64")).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  return { id, timestamp: String(timestamp), signature: `v1,${hmac}` };
}

test("a webhook signed with the secret verifies; a changed body, another secret or a stale time does not", () => {
  const now = 1_700_000_000_000;
  const raw = '{"type":"approval.decided"}';
  const good = sign("msg_1", 1_700_000_000, raw);
  assert.equal(verifyWebhookSignature({ ...good, rawBody: raw, secret, nowMs: now }), true);
  assert.equal(verifyWebhookSignature({ ...good, rawBody: raw.replace("decided", "refused"), secret, nowMs: now }), false);
  assert.equal(verifyWebhookSignature({ ...good, rawBody: raw, secret: `whsec_${randomBytes(12).toString("base64")}`, nowMs: now }), false);
  assert.equal(verifyWebhookSignature({ ...good, rawBody: raw, secret, nowMs: now + 5 * 60_000 + 1 }), false);
});

test("the journal gives a claim to one caller only, and once() runs its effect once", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kit-journal-"));
  try {
    const journal = new Journal(dir);
    assert.equal(await journal.claim("effect", "T-1:reply", { state: "pending" }), true);
    assert.equal(await journal.claim("effect", "T-1:reply", { state: "pending" }), false);
    let runs = 0;
    const first = await once(journal, "T-1:send", async () => {
      runs++;
      return { sent: true };
    });
    const second = await once(journal, "T-1:send", async () => {
      runs++;
      return { sent: false };
    });
    assert.deepEqual(first, { sent: true });
    assert.deepEqual(second, { sent: true });
    assert.equal(runs, 1);
    await assert.rejects(
      once(journal, "T-1:refused", async () => {
        throw new WorldError("invalid_args", "no such field");
      }),
      WorldError,
    );
    await assert.rejects(once(journal, "T-1:refused", async () => "never runs"), /world refused/);
    await journal.write("request", "../../escape", { safe: true });
    assert.deepEqual(await journal.read("request", "../../escape"), { safe: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a world answer is unwrapped from the envelope; a refusal is thrown; an outage is a plain error", () => {
  assert.deepEqual(unwrapWorldAnswer({ ok: true, data: { status: "ok", replayed: false, response: { approval_id: "ap-1" }, tool: "teamchat_request_approval" }, error: null, grade: null }), { approval_id: "ap-1" });
  assert.throws(
    () => unwrapWorldAnswer({ ok: false, data: null, error: { code: "bad_request", message: "no such order" }, grade: null }),
    (error: unknown) => error instanceof WorldError && error.code === "bad_request",
  );
  assert.throws(
    () => unwrapWorldAnswer({ ok: true, data: { status: "unavailable", replayed: false, response: { error: "service_unavailable", status: 503 }, tool: "helpdesk_reply" }, error: null, grade: null }),
    (error: unknown) => error instanceof Error && !(error instanceof WorldError) && /unavailable/.test(error.message),
  );
  assert.deepEqual(unwrapWorldAnswer({ arbitrary: "shape" }), { arbitrary: "shape" });
});

test("the intent reader sends questions and accepts only a boolean for every one of them", async () => {
  const server = await import("node:http").then(({ createServer }) =>
    createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const body = JSON.parse(raw) as { text: string; questions: { name: string }[] };
        assert.equal(body.text, "please refund 5");
        const flags = Object.fromEntries(body.questions.map((q) => [q.name, q.name === "asked_refund"]));
        res.end(JSON.stringify({ flags }));
      });
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  try {
    const reader = new IntentReader({ url: `http://127.0.0.1:${port}/intent`, token: "t" });
    const flags = await reader.read("please refund 5", [
      { name: "asked_refund", question: "does the message ask for a refund?" },
      { name: "mentions_defect", question: "does the message say the item is defective?" },
    ]);
    assert.deepEqual(flags, { asked_refund: true, mentions_defect: false });
    assert.equal(await new IntentReader({}).read("x", [{ name: "a", question: "q" }]), undefined);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
