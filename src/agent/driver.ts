import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { PACKAGE_ROOT, type HarnessPaths } from "../config.js";
import { runInSandbox, ensureAgentNetwork, jobContainerArgs, ownForAgent, BUILDER_IMAGE } from "../sandbox/docker.js";
import { logEvent } from "../util/log.js";
import { run, type RunResult } from "../util/proc.js";

export interface AgentJob {
  role: "architect" | "builder" | "verifier" | "other";
  /** "host" runs the runner on the host (no shell tools); "container" runs it inside the builder container. */
  mode: "host" | "container";
  prompt: string;
  productId?: string;
  productDir?: string;
  cwd?: string;
  resume?: string;
  outputSchema?: Record<string, unknown>;
  tools?: string[];
  disallowedTools?: string[];
  appendSystemPrompt?: string;
  systemPrompt?: string;
  maxTurns?: number;
  timeoutMs?: number;
  policy?: Record<string, unknown>;
  purpose?: string;
}

export interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

export interface AgentRunResult {
  ok: boolean;
  subtype?: string;
  structured?: unknown;
  text: string;
  sessionId?: string;
  error?: string;
  events: AgentEvent[];
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; [key: string]: unknown };
  numTurns?: number;
  durationMs?: number;
  exitCode: number;
  timedOut?: boolean;
}

export interface AgentDriver {
  run(job: AgentJob): Promise<AgentRunResult>;
}

export interface SdkDriverOptions {
  paths: HarnessPaths;
  gatewayHostUrl: string;
  gatewayToken: string;
  /** URL of the gateway as seen from inside the builder container (host's bridge IP on the internal network). */
  containerGatewayUrl?: string;
  image?: string;
  maxOutputChars?: number;
}

function parseEvents(stdout: string): AgentEvent[] {
  const events: AgentEvent[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line) as AgentEvent;
      if (value && typeof value === "object" && typeof value.type === "string") events.push(value);
    } catch {
      // ignore non-JSON lines
    }
  }
  return events;
}

function resultFrom(stdout: string, stderr: string, exitCode: number, timedOut: boolean): AgentRunResult {
  const events = parseEvents(stdout);
  const resultEvent = [...events].reverse().find((event) => event.type === "result");
  const errorEvent = [...events].reverse().find((event) => event.type === "error");
  const init = events.find((event) => event.type === "system");
  const structured = resultEvent?.structured_output;
  const subtype = typeof resultEvent?.subtype === "string" ? resultEvent.subtype : undefined;
  const sessionId = (typeof resultEvent?.session_id === "string" ? resultEvent.session_id : undefined) ?? (typeof init?.session_id === "string" ? init.session_id : undefined);
  const isError = resultEvent?.is_error === true || (subtype !== undefined && subtype !== "success");
  const detail = stderr.trim().slice(-600);
  const error = errorEvent
    ? String(errorEvent.message ?? "agent error")
    : isError
      ? `agent result ${subtype}`
      : timedOut
        ? "the agent run timed out"
        : !resultEvent && exitCode !== 0
          ? `the agent runner exited ${exitCode}${detail ? `: ${detail}` : ""}`
          : undefined;
  return {
    ok: Boolean(resultEvent) && !isError && !timedOut && exitCode === 0,
    ...(subtype ? { subtype } : {}),
    structured,
    text: typeof resultEvent?.result === "string" ? resultEvent.result : "",
    ...(sessionId ? { sessionId } : {}),
    ...(error ? { error } : {}),
    events,
    ...(resultEvent?.usage ? { usage: resultEvent.usage as AgentRunResult["usage"] } : {}),
    ...(typeof resultEvent?.num_turns === "number" ? { numTurns: resultEvent.num_turns } : {}),
    ...(typeof resultEvent?.duration_ms === "number" ? { durationMs: resultEvent.duration_ms } : {}),
    exitCode,
    ...(timedOut ? { timedOut: true } : {}),
  };
}

export class SdkDriver implements AgentDriver {
  private containerGatewayUrl: string | undefined;

  constructor(private readonly opts: SdkDriverOptions) {}

  /** The sandbox command helper (npm test / typecheck inside the image). */
  async runInSandbox(productDir: string, command: string, args: string[] = []): Promise<RunResult> {
    return runInSandbox({ productDir, command, args, image: this.opts.image ?? BUILDER_IMAGE });
  }

  private async containerUrl(): Promise<string> {
    if (this.opts.containerGatewayUrl) return this.opts.containerGatewayUrl;
    if (!this.containerGatewayUrl) {
      const gatewayIp = await ensureAgentNetwork();
      const port = new URL(this.opts.gatewayHostUrl).port;
      this.containerGatewayUrl = `http://${gatewayIp}:${port}`;
    }
    return this.containerGatewayUrl;
  }

  async run(job: AgentJob): Promise<AgentRunResult> {
    const timeoutMs = job.timeoutMs ?? 20 * 60_000;
    const runner = join(PACKAGE_ROOT, "src", "sandbox", "sdk-runner.mjs");
    const payload = JSON.stringify({
      prompt: job.prompt,
      cwd: job.mode === "container" ? "/work" : (job.cwd ?? job.productDir ?? PACKAGE_ROOT),
      model: "deepseek-flash",
      tools: job.tools,
      disallowedTools: job.disallowedTools,
      appendSystemPrompt: job.appendSystemPrompt,
      ...(job.systemPrompt ? { systemPrompt: job.systemPrompt } : {}),
      maxTurns: job.maxTurns,
      timeoutMs,
      ...(job.resume ? { resume: job.resume } : {}),
      ...(job.outputSchema ? { outputSchema: job.outputSchema } : {}),
      policy: job.policy,
    });
    const started = Date.now();

    if (job.mode === "host") {
      const env = {
        ...process.env,
        ANTHROPIC_BASE_URL: this.opts.gatewayHostUrl,
        ANTHROPIC_AUTH_TOKEN: this.opts.gatewayToken,
        ANTHROPIC_API_KEY: this.opts.gatewayToken,
        ANTHROPIC_MODEL: "deepseek-flash",
        ANTHROPIC_DEFAULT_OPUS_MODEL: "deepseek-flash",
        ANTHROPIC_DEFAULT_SONNET_MODEL: "deepseek-flash",
        ANTHROPIC_DEFAULT_HAIKU_MODEL: "deepseek-flash",
        CLAUDE_CODE_SUBAGENT_MODEL: "deepseek-flash",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        DISABLE_TELEMETRY: "1",
      };
      const result = await run(process.execPath, [runner], { cwd: job.cwd ?? job.productDir ?? PACKAGE_ROOT, env, input: payload, timeoutMs: timeoutMs + 15_000 });
      const parsed = resultFrom(result.stdout, result.stderr, result.code, result.code === 124);
      logEvent("agent_job", { role: job.role, mode: "host", ok: parsed.ok, subtype: parsed.subtype, ms: Date.now() - started, session: parsed.sessionId });
      return parsed;
    }

    if (!job.productDir || !job.productId) throw new Error("a container job needs productDir and productId");
    const agentHome = join(this.opts.paths.agents, job.productId);
    await mkdir(agentHome, { recursive: true });
    await ownForAgent(job.productDir, agentHome);
    const gatewayUrl = await this.containerUrl();
    const name = `trp-sdk-job-${job.role}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const args = ["run", "--rm", "-i", "--name", name, ...jobContainerArgs({ productDir: job.productDir, agentHome, gatewayUrl, nonce: this.opts.gatewayToken, image: this.opts.image ?? BUILDER_IMAGE })];
    const result = await run("docker", args, { input: payload, timeoutMs: timeoutMs + 15_000 });
    if (result.code === 124) await run("docker", ["kill", name]).catch(() => undefined);
    const parsed = resultFrom(result.stdout, result.stderr, result.code, result.code === 124);
    logEvent("agent_job", { role: job.role, mode: "container", ok: parsed.ok, subtype: parsed.subtype, ms: Date.now() - started, session: parsed.sessionId });
    return parsed;
  }
}

/** A driver for tests and scripted runs: the script decides each result and may edit the product directory. */
export class ScriptedDriver implements AgentDriver {
  readonly jobs: AgentJob[] = [];

  constructor(private readonly script: (job: AgentJob, index: number) => Partial<AgentRunResult> | Promise<Partial<AgentRunResult>>) {}

  async run(job: AgentJob): Promise<AgentRunResult> {
    this.jobs.push(job);
    const produced = await this.script(job, this.jobs.length - 1);
    return {
      ok: true,
      subtype: "success",
      text: "",
      events: [],
      exitCode: 0,
      ...produced,
    };
  }
}

/** A run result that reports the agent as having finished cleanly. */
export function successResult(extra: Partial<AgentRunResult> = {}): Partial<AgentRunResult> {
  return { ok: true, subtype: "success", sessionId: "scripted-session", ...extra };
}
