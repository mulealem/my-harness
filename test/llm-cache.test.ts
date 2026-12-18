import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requestCacheKey } from "../src/llm/cache.js";
import { LlmGateway } from "../src/llm/gateway.js";

test("the replay LLM cache key ignores volatile metadata/system-reminders but follows real prompt changes", () => {
  const request = (text: string, session: string, gitStatus: string) => ({
    model: "deepseek-flash",
    system: "stable system",
    messages: [{ role: "user", content: [{ type: "text", text: `<system-reminder>\n${gitStatus}\n</system-reminder>\n${text}` }] }],
    metadata: { user_id: JSON.stringify({ session_id: session }) },
    stream: true,
  });
  const first = request("identify the policy", "session-a", "clean");
  const second = request("identify the policy", "session-b", "dirty with new commit");
  assert.equal(requestCacheKey(first), requestCacheKey(second));
  assert.notEqual(requestCacheKey(first), requestCacheKey(request("identify another policy", "session-a", "clean")));
  const exchange = (at: string) => ({ tool_result: JSON.stringify({ n: 1, at, persona_id: "sam", answer: "same" }) });
  assert.equal(
    requestCacheKey({ model: "deepseek-flash", messages: [{ role: "user", content: exchange("2026-12-18T12:02:20.284Z") }] }),
    requestCacheKey({ model: "deepseek-flash", messages: [{ role: "user", content: exchange("2026-12-18T13:08:44.147Z") }] }),
  );
});

test("the gateway caches streaming SSE model responses for replay too", async () => {
  let upstreamCalls = 0;
  const upstream = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      upstreamCalls++;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":3}}}\n\n`);
      res.write(`event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"text":"streamed"}}\n\n`);
      res.write(`event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":2}}\n\n`);
      res.end(`event: message_stop\ndata: {"type":"message_stop"}\n\n`);
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  const address = upstream.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const cacheDir = await mkdtemp(join(tmpdir(), "llm-cache-sse-"));
  const gateway = await new LlmGateway({ apiKey: "unused", baseUrl: `http://127.0.0.1:${port}`, cacheDir }).start(0, "127.0.0.1");
  try {
    const payload = { model: "deepseek-flash", messages: [{ role: "user", content: "stream please" }], stream: true };
    const first = await fetch(`${gateway.url}/v1/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const firstText = await first.text();
    const second = await fetch(`${gateway.url}/v1/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const secondText = await second.text();
    assert.equal(firstText, secondText);
    assert.match(firstText, /streamed/);
    assert.equal(upstreamCalls, 1);
    assert.equal(gateway.calls[1]?.cached, true);
  } finally {
    await gateway.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test("the gateway serves a repeated model request from the replay cache without calling upstream again", async () => {
  let upstreamCalls = 0;
  const upstream = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      upstreamCalls++;
      const body = JSON.parse(raw) as { stream?: boolean };
      assert.equal(body.stream, undefined);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: `msg-${upstreamCalls}`, content: [{ type: "text", text: "cached answer" }], usage: { input_tokens: 5, output_tokens: 2 } }));
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  const address = upstream.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const cacheDir = await mkdtemp(join(tmpdir(), "llm-cache-"));
  const gateway = await new LlmGateway({ apiKey: "unused", baseUrl: `http://127.0.0.1:${port}`, cacheDir }).start(0, "127.0.0.1");
  try {
    const payload = { model: "deepseek-flash", messages: [{ role: "user", content: "hello" }], metadata: { session_id: "one" } };
    const first = await fetch(`${gateway.url}/v1/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const firstText = await first.text();
    const secondPayload = { ...payload, metadata: { session_id: "two" } };
    const second = await fetch(`${gateway.url}/v1/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(secondPayload) });
    const secondText = await second.text();
    assert.equal(firstText, secondText);
    assert.equal(upstreamCalls, 1, "the second identical request came from the cache");
    assert.equal(gateway.calls[1]?.cached, true);
    assert.equal(gateway.calls[1]?.costUsd, 0);
    assert.equal(gateway.spent, gateway.calls[0]?.costUsd);
  } finally {
    await gateway.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    await rm(cacheDir, { recursive: true, force: true });
  }
});
