import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { chownSync, mkdtempSync } from "node:fs";
import { chmod, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LlmGateway, readSecrets, type GatewayCall } from "../src/llm/gateway.js";

/**
 * Phase 0, second half: the same SDK job inside the locked-down builder
 * container. The container is on an internal Docker network: it can reach the
 * host gateway (the only service with the DeepSeek key) and nothing else.
 */

const NETWORK = "trp-sdk-internal";
const IMAGE = process.env.TRP_BUILDER_IMAGE ?? "trp-sdk-builder:dev";
const MODEL = "deepseek-flash";

function docker(args: string[], input?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/** Parses the NDJSON the runner writes and prints a compact summary. */
function parseEvents(text: string): { events: Record<string, unknown>[]; result?: Record<string, unknown>; error?: string } {
  const events: Record<string, unknown>[] = [];
  let result: Record<string, unknown> | undefined;
  let error: string | undefined;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as Record<string, unknown>;
      events.push(event);
      if (event.type === "result") result = event;
      if (event.type === "error") error = String(event.message ?? "error");
    } catch {
      // Non-JSON stdout lines (if any) are ignored.
    }
  }
  return { events, result, error };
}

const secrets = await readSecrets(process.env.TRP_SECRETS ?? "/root/.config/trp/secrets.env");
const apiKey = secrets.DEEPSEEK_API_KEY;
if (!apiKey) throw new Error("DEEPSEEK_API_KEY is not in the secrets file");
const nonce = `nonce-${randomBytes(12).toString("hex")}`;

try {
  execFileSync("docker", ["network", "create", "--internal", NETWORK], { stdio: "ignore" });
} catch {
  // Already exists.
}
const gatewayIp = execFileSync("docker", ["network", "inspect", NETWORK, "--format", "{{(index .IPAM.Config 0).Gateway}}"], { encoding: "utf8" }).trim();
const gateway = await new LlmGateway({ apiKey, authToken: nonce, model: MODEL }).start(0, "0.0.0.0");
const gatewayPort = new URL(gateway.url).port;
const gatewayUrl = `http://${gatewayIp}:${gatewayPort}`;

const work = mkdtempSync(join(tmpdir(), "trp-sdk-container-work-"));
const agentHome = mkdtempSync(join(tmpdir(), "trp-sdk-container-home-"));
await chmod(work, 0o755);
await chmod(agentHome, 0o755);
chownSync(work, 10001, 10001);
chownSync(agentHome, 10001, 10001);
const claudeHome = join(agentHome, ".claude");
await mkdir(claudeHome, { recursive: true });
chownSync(claudeHome, 10001, 10001);

const containerEnv = {
  HOME: "/agent-home",
  CLAUDE_CONFIG_DIR: "/agent-home/.claude",
  ANTHROPIC_BASE_URL: gatewayUrl,
  ANTHROPIC_AUTH_TOKEN: nonce,
  ANTHROPIC_API_KEY: nonce,
  ANTHROPIC_MODEL: MODEL,
  ANTHROPIC_DEFAULT_OPUS_MODEL: MODEL,
  ANTHROPIC_DEFAULT_SONNET_MODEL: MODEL,
  ANTHROPIC_DEFAULT_HAIKU_MODEL: MODEL,
  CLAUDE_CODE_SUBAGENT_MODEL: MODEL,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  DISABLE_TELEMETRY: "1",
};
const dockerEnvArgs = Object.entries(containerEnv).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
const commonArgs = [
  `--network=${NETWORK}`,
  "--read-only",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "--user=10001:10001",
  "--tmpfs=/tmp:rw,size=64m",
  ...dockerEnvArgs,
  "-v",
  `${work}:/work:rw`,
  "-v",
  `${agentHome}:/agent-home:rw`,
];

const schema = {
  type: "object",
  properties: { word: { type: "string" }, number: { type: "number" }, file_has_42: { type: "boolean" } },
  required: ["word", "number", "file_has_42"],
  additionalProperties: false,
};

async function runJob(label: string, job: Record<string, unknown>): Promise<{ result?: Record<string, unknown>; sessionId?: string; error?: string; events: Record<string, unknown>[] }> {
  const response = await docker(["run", "--rm", "-i", "--name", `trp-sdk-smoke-${label}-${randomBytes(3).toString("hex")}`, ...commonArgs, IMAGE], JSON.stringify(job));
  const parsed = parseEvents(response.stdout);
  const sessionId = [...parsed.events].reverse().map((e) => e.session_id).find((id) => typeof id === "string") as string | undefined;
  console.log(
    JSON.stringify({
      label,
      exit: response.code,
      events: parsed.events.length,
      eventSummary: parsed.events.map((e) => (e.type === "tool_pre" ? `tool:${e.tool}` : String(e.type))).slice(0, 30),
      subtype: parsed.result?.subtype,
      structured_output: parsed.result?.structured_output,
      session_id: sessionId,
      error: parsed.error ?? (response.stderr ? response.stderr.slice(-500) : undefined),
    }),
  );
  return { result: parsed.result, sessionId, error: parsed.error, events: parsed.events };
}

try {
  const first = await runJob("tools", {
    cwd: "/work",
    prompt: [
      "Work only inside /work.",
      "1. Use the Write tool to create `hello.mjs` containing exactly: `export const answer = 41; console.log('answer', answer);`",
      "2. Use the Edit tool to change 41 to 42.",
      "3. Use the Bash tool to run `node hello.mjs`.",
      "4. Answer with one sentence that includes the console output.",
    ].join("\n"),
    tools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash"],
    maxTurns: 16,
    timeoutMs: 180_000,
    policy: { allowedWriteRoots: ["/work"], allowedReadRoots: ["/work"], typecheckOnEdit: false },
  });
  const content = await readFile(join(work, "hello.mjs"), "utf8").catch(() => "(missing)");
  console.log("hello.mjs:", content.trim());
  if (!first.sessionId) throw new Error("no session id from the first container job");

  const second = await runJob("resume-structured", {
    cwd: "/work",
    prompt: "You already created hello.mjs in this session. Answer with the structured object: word is exactly 'done', number is 42, and file_has_42 says whether hello.mjs now contains 42.",
    tools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash"],
    maxTurns: 8,
    timeoutMs: 120_000,
    resume: first.sessionId,
    outputSchema: schema,
    policy: { allowedWriteRoots: ["/work"], allowedReadRoots: ["/work"], typecheckOnEdit: false },
  });

  // Egress: the container reaches the gateway but not the internet, and no key is in its environment.
  const probe = await docker([
    "run",
    "--rm",
    "--entrypoint",
    "node",
    ...commonArgs,
    IMAGE,
    "-e",
    `const results = await Promise.all([fetch(${JSON.stringify(gatewayUrl + "/health")}).then(r=>'gateway:'+r.status).catch(e=>'gateway:ERR:'+(e.cause?.code||e.message)), fetch('https://api.deepseek.com/').then(r=>'internet:'+r.status).catch(e=>'internet:blocked:'+(e.cause?.code||e.message))]); console.log(results.join(' | '));`,
  ]);
  const envProbe = await docker(["run", "--rm", "--entrypoint", "env", ...commonArgs, IMAGE]);
  const keyInEnv = envProbe.stdout.split("\n").some((line) => /^DEEPSEEK_API_KEY=/.test(line) || line.includes(apiKey));

  const askedModels = [...new Set(gateway.calls.map((call: GatewayCall) => call.askedModel))];
  const sentModels = [...new Set(gateway.calls.map((call: GatewayCall) => call.model))];
  const usage = gateway.calls.reduce((sum, call) => ({ input: sum.input + call.usage.input, output: sum.output + call.usage.output, cacheRead: sum.cacheRead + call.usage.cacheRead }), { input: 0, output: 0, cacheRead: 0 });
  console.log(
    JSON.stringify({
      egress: probe.stdout.trim(),
      keyVisibleInContainerEnv: keyInEnv,
      gateway: { requests: gateway.calls.length, askedModels, sentModels, usage, costUsd: Number(gateway.spent.toFixed(4)) },
      failedStatuses: gateway.calls.filter((call) => call.status >= 400).map((call) => ({ status: call.status, error: call.error })),
    }),
  );

  const structured = (second.result?.structured_output ?? {}) as { word?: string; number?: number; file_has_42?: boolean };
  const onlyFlash = gateway.calls.length > 0 && gateway.calls.every((call) => call.model === MODEL);
  const internetBlocked = /internet:blocked/.test(probe.stdout);
  const ok = content.includes("42") && structured.word === "done" && structured.number === 42 && structured.file_has_42 === true && onlyFlash && internetBlocked && !keyInEnv;
  console.log(ok ? "SPIKE CONTAINER OK" : "SPIKE CONTAINER FAILED");
  if (!ok) process.exitCode = 1;
} finally {
  await gateway.close();
}
