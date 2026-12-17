import { join } from "node:path";
import { PACKAGE_ROOT } from "../config.js";
import { run, runOk, type RunResult } from "../util/proc.js";

export const BUILDER_IMAGE = process.env.TRP_BUILDER_IMAGE ?? "trp-sdk-builder:dev";
export const AGENT_NETWORK = process.env.TRP_AGENT_NETWORK ?? "trp-sdk-internal";
export const NODE_MODULES_MOUNT = join(PACKAGE_ROOT, "node_modules");

/** Ensures the internal Docker network exists (no external route) and returns its host gateway IP. */
export async function ensureAgentNetwork(): Promise<string> {
  try {
    await runOk("docker", ["network", "inspect", AGENT_NETWORK, "--format", "{{(index .IPAM.Config 0).Gateway}}"]);
  } catch {
    const created = await run("docker", ["network", "create", "--internal", AGENT_NETWORK]);
    if (created.code !== 0 && !/already exists/i.test(created.stderr)) throw new Error(`could not create Docker network ${AGENT_NETWORK}: ${created.stderr.slice(0, 300)}`);
  }
  return (await runOk("docker", ["network", "inspect", AGENT_NETWORK, "--format", "{{(index .IPAM.Config 0).Gateway}}"])).trim();
}

/** Hands a product directory and an agent home to the unprivileged container user (10001). */
export async function ownForAgent(...paths: string[]): Promise<void> {
  await run("chown", ["-R", "10001:10001", ...paths]);
}

/** The SDK environment passed into the builder container: a per-run nonce and the gateway URL, never the real key. */
export function sdkEnv(gatewayUrl: string, nonce: string, extra: Record<string, string> = {}): Record<string, string> {
  const model = "deepseek-flash";
  return {
    ANTHROPIC_BASE_URL: gatewayUrl,
    ANTHROPIC_AUTH_TOKEN: nonce,
    ANTHROPIC_API_KEY: nonce,
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    CLAUDE_CODE_SUBAGENT_MODEL: model,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_TELEMETRY: "1",
    HOME: "/agent-home",
    CLAUDE_CONFIG_DIR: "/agent-home/.claude",
    TRP_TYPECHECK: "1",
    ...extra,
  };
}

export function dockerEnvFlags(env: Record<string, string>): string[] {
  return Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
}

/** Base flags for a job container: read-only root, no capabilities, unprivileged user, only the work dirs mounted. */
export function jobContainerArgs(input: { productDir: string; agentHome: string; gatewayUrl: string; nonce: string; network?: string; image?: string }): string[] {
  return [
    `--network=${input.network ?? AGENT_NETWORK}`,
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user=10001:10001",
    "--tmpfs=/tmp:rw,size=128m",
    ...dockerEnvFlags(sdkEnv(input.gatewayUrl, input.nonce)),
    "-v",
    `${input.productDir}:/work:rw`,
    "-v",
    `${NODE_MODULES_MOUNT}:/work/node_modules:ro`,
    "-v",
    `${input.agentHome}:/agent-home:rw`,
    input.image ?? BUILDER_IMAGE,
  ];
}

/** Runs a command (npm test, npm run typecheck) inside the builder image against a product directory, with no network. */
export async function runInSandbox(input: { productDir: string; command: string; args?: string[]; timeoutMs?: number; image?: string }): Promise<RunResult> {
  await ownForAgent(input.productDir);
  const containerName = `trp-sdk-run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return run(
    "docker",
    [
      "run",
      "--rm",
      "--name",
      containerName,
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--user=10001:10001",
      "--tmpfs=/tmp:rw,size=256m",
      "-e",
      "HOME=/tmp",
      "-e",
      "npm_config_cache=/tmp/npm-cache",
      "-v",
      `${input.productDir}:/work:rw`,
      "-v",
      `${NODE_MODULES_MOUNT}:/work/node_modules:ro`,
      "-w",
      "/work",
      "--entrypoint",
      input.command,
      input.image ?? BUILDER_IMAGE,
      ...(input.args ?? []),
    ],
    { timeoutMs: input.timeoutMs ?? 180_000 },
  );
}
