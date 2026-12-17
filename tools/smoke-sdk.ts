import { randomBytes } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { LlmGateway, readSecrets } from "../src/llm/gateway.js";

/**
 * Phase 0 spike: prove the Claude Agent SDK runs on deepseek-flash through our
 * gateway — tool use (write, edit, bash), a structured final answer, session
 * resume — and that no request ever leaves for a model other than deepseek-flash.
 */

const secrets = await readSecrets(process.env.TRP_SECRETS ?? "/root/.config/trp/secrets.env");
const apiKey = secrets.DEEPSEEK_API_KEY;
if (!apiKey) throw new Error("DEEPSEEK_API_KEY is not in the secrets file");
const nonce = `nonce-${randomBytes(12).toString("hex")}`;
const gateway = await new LlmGateway({ apiKey, authToken: nonce, model: "deepseek-flash" }).start();
const work = await mkdtemp(join(tmpdir(), "trp-sdk-spike-"));
const claudeHome = join(work, ".claude-home");
const env: Record<string, string | undefined> = {
  ...process.env,
  ANTHROPIC_BASE_URL: gateway.url,
  ANTHROPIC_AUTH_TOKEN: nonce,
  ANTHROPIC_API_KEY: nonce,
  ANTHROPIC_MODEL: "deepseek-flash",
  ANTHROPIC_DEFAULT_OPUS_MODEL: "deepseek-flash",
  ANTHROPIC_DEFAULT_SONNET_MODEL: "deepseek-flash",
  ANTHROPIC_DEFAULT_HAIKU_MODEL: "deepseek-flash",
  CLAUDE_CODE_SUBAGENT_MODEL: "deepseek-flash",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  DISABLE_TELEMETRY: "1",
  CLAUDE_CONFIG_DIR: claudeHome,
};

function sessionOf(message: SDKMessage): string | undefined {
  const candidate = message as unknown as { session_id?: string };
  return typeof candidate.session_id === "string" ? candidate.session_id : undefined;
}

async function run(label: string, prompt: string, options: Options): Promise<{ result?: Record<string, unknown>; sessionId?: string; types: string[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("spike query timed out")), Number(process.env.SPIKE_TIMEOUT_MS ?? 240_000));
  let sessionId: string | undefined;
  let result: Record<string, unknown> | undefined;
  const types: string[] = [];
  try {
    for await (const message of query({ prompt, options: { ...options, abortController: controller } })) {
      types.push(message.type);
      sessionId ??= sessionOf(message);
      if (message.type === "result") {
        result = message as unknown as Record<string, unknown>;
        sessionId ??= sessionOf(message);
      }
    }
  } finally {
    clearTimeout(timer);
  }
  console.log(
    JSON.stringify({
      label,
      types,
      session_id: sessionId,
      subtype: result?.subtype,
      is_error: result?.is_error,
      num_turns: result?.num_turns,
      duration_ms: result?.duration_ms,
      result: typeof result?.result === "string" ? result.result.slice(0, 400) : result?.result,
      structured_output: result?.structured_output,
      usage: result?.usage,
    }),
  );
  return { result, sessionId, types };
}

try {
  const base: Options = {
    model: "deepseek-flash",
    cwd: work,
    env,
    settingSources: [],
    systemPrompt: { type: "preset", preset: "claude_code" },
    tools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash"],
    allowedTools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash"],
    permissionMode: "default",
    // Root may not use --dangerously-skip-permissions; the SDK asks the host instead.
    canUseTool: async (_toolName, input) => ({ behavior: "allow" as const, updatedInput: input }),
    maxTurns: 16,
    persistSession: true,
  };
  const first = await run(
    "tools",
    [
      "Work only inside the current directory.",
      "1. Use the Write tool to create `hello.mjs` containing exactly: `export const answer = 41; console.log('answer', answer);`",
      "2. Use the Edit tool to change 41 to 42.",
      "3. Use the Bash tool to run `node hello.mjs`.",
      "4. Reply with one sentence that includes the console output.",
    ].join("\n"),
    base,
  );
  const content = await readFile(join(work, "hello.mjs"), "utf8").catch(() => "(missing)");
  console.log("hello.mjs:", content.trim());
  if (!first.sessionId) throw new Error("the first query returned no session id");

  const schema = {
    type: "object",
    properties: {
      word: { type: "string" },
      number: { type: "number" },
      file_has_42: { type: "boolean" },
    },
    required: ["word", "number", "file_has_42"],
    additionalProperties: false,
  };
  await run(
    "resume-structured",
    "You already created hello.mjs in this session. Answer with the structured object: word is exactly 'done', number is 42, and file_has_42 says whether hello.mjs now contains 42.",
    { ...base, resume: first.sessionId, outputFormat: { type: "json_schema", schema } },
  );

  const askedModels = [...new Set(gateway.calls.map((call) => call.askedModel))];
  const sentModels = [...new Set(gateway.calls.map((call) => call.model))];
  const usage = gateway.calls.reduce(
    (sum, call) => ({ input: sum.input + call.usage.input, output: sum.output + call.usage.output, cacheRead: sum.cacheRead + call.usage.cacheRead }),
    { input: 0, output: 0, cacheRead: 0 },
  );
  console.log(
    JSON.stringify({
      gateway: { requests: gateway.calls.length, askedModels, sentModels, usage, costUsd: Number(gateway.spent.toFixed(4)) },
      failedStatuses: gateway.calls.filter((call) => call.status >= 400).map((call) => ({ status: call.status, error: call.error })),
    }),
  );
  const onlyFlash = gateway.calls.length > 0 && gateway.calls.every((call) => call.model === "deepseek-flash");
  const ok = content.includes("42") && onlyFlash;
  if (!ok) {
    console.error("SPIKE FAILED", { fileOk: content.includes("42"), onlyFlash });
    process.exitCode = 1;
  } else {
    console.log("SPIKE OK");
  }
} finally {
  await gateway.close();
}
