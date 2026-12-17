import { randomBytes } from "node:crypto";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { MODEL, PACKAGE_ROOT, SECRETS_FILE } from "../src/config.js";
import { LlmGateway, readSecrets } from "../src/llm/gateway.js";
import { run } from "../src/util/proc.js";
import { BUILDER_IMAGE, ensureAgentNetwork } from "../src/sandbox/docker.js";

/**
 * `npm run doctor`: checks everything a real run needs before it starts —
 * Node, Docker and the builder image, a Claude Agent SDK round trip on
 * deepseek-flash through our gateway (structured output), the builder
 * container on the internal network, and that all traffic was deepseek-flash.
 */
const checks: Record<string, unknown> = {};
let ok = true;
const fail = (name: string, detail: string) => {
  ok = false;
  checks[name] = { ok: false, detail };
};
const pass = (name: string, detail: unknown = true) => {
  checks[name] = { ok: true, detail };
};

pass("node", process.version);
const secrets = await readSecrets(SECRETS_FILE);
if (!secrets.DEEPSEEK_API_KEY) fail("deepseek_key", `DEEPSEEK_API_KEY is not in ${SECRETS_FILE}; the gateway cannot reach deepseek-flash`);
else pass("deepseek_key", "present in the secrets file (value not shown)");

const dockerVersion = await run("docker", ["version", "--format", "{{.Server.Version}}"], { timeoutMs: 15_000 });
if (dockerVersion.code !== 0) fail("docker", dockerVersion.stderr.slice(0, 300));
else pass("docker", dockerVersion.stdout.trim());
const image = await run("docker", ["image", "inspect", BUILDER_IMAGE, "--format", "{{.Id}}"], { timeoutMs: 15_000 });
if (image.code !== 0) fail("builder_image", `${BUILDER_IMAGE} is not built: docker build -t ${BUILDER_IMAGE} -f docker/builder.Dockerfile .`);
else pass("builder_image", BUILDER_IMAGE);
for (const relative of ["src/sandbox/sdk-runner.mjs", "README.md"]) {
  try {
    await access(join(PACKAGE_ROOT, relative));
  } catch {
    fail("file:" + relative, "missing");
  }
}

if (secrets.DEEPSEEK_API_KEY) {
  const nonce = `nonce-${randomBytes(12).toString("hex")}`;
  const gateway = await new LlmGateway({ apiKey: secrets.DEEPSEEK_API_KEY, authToken: nonce, model: MODEL }).start(0);
  try {
    try {
      const gatewayIp = await ensureAgentNetwork();
      pass("agent_network", { name: "trp-sdk-internal", gateway_ip: gatewayIp });
    } catch (error) {
      fail("agent_network", error instanceof Error ? error.message : String(error));
    }
    const schema = { type: "object", properties: { ok: { type: "boolean" }, model: { type: "string" } }, required: ["ok", "model"], additionalProperties: false };
    try {
      let structured: unknown;
      let contentType = "";
      for await (const message of query({
        prompt: "Reply with the structured object: ok is true and model is the model id you are.",
        options: {
          model: MODEL,
          cwd: PACKAGE_ROOT,
          env: {
            ...process.env,
            ANTHROPIC_BASE_URL: gateway.url,
            ANTHROPIC_AUTH_TOKEN: nonce,
            ANTHROPIC_API_KEY: nonce,
            ANTHROPIC_MODEL: MODEL,
            ANTHROPIC_DEFAULT_OPUS_MODEL: MODEL,
            ANTHROPIC_DEFAULT_SONNET_MODEL: MODEL,
            ANTHROPIC_DEFAULT_HAIKU_MODEL: MODEL,
            CLAUDE_CODE_SUBAGENT_MODEL: MODEL,
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
            DISABLE_TELEMETRY: "1",
          },
          settingSources: [],
          systemPrompt: { type: "preset", preset: "claude_code" },
          tools: [],
          disallowedTools: ["Read", "Write", "Edit", "MultiEdit", "Glob", "Grep", "Bash", "WebFetch", "WebSearch", "Task", "Agent", "NotebookEdit", "TodoWrite"],
          permissionMode: "default",
          maxTurns: 3,
          persistSession: false,
          outputFormat: { type: "json_schema", schema },
        },
      })) {
        const m = message as unknown as { type?: string; structured_output?: unknown; result?: string };
        if (m.type === "result") structured = m.structured_output ?? m.result;
      }
      contentType = JSON.stringify(structured);
      const models = [...new Set(gateway.calls.map((call) => call.model))];
      if (!models.every((model) => model === MODEL)) fail("model_forced", models.join(","));
      else if (!/"ok":true/.test(contentType)) fail("sdk_round_trip", contentType.slice(0, 200));
      else pass("sdk_round_trip", { requests: gateway.calls.length, models, cost_usd: Number(gateway.spent.toFixed(4)) });
    } catch (error) {
      fail("sdk_round_trip", error instanceof Error ? error.message.slice(0, 400) : String(error));
    }
  } finally {
    await gateway.close();
  }
}

console.log(JSON.stringify(checks, null, 2));
console.log(ok ? "DOCTOR OK" : "DOCTOR FOUND PROBLEMS");
if (!ok) process.exitCode = 1;
