#!/usr/bin/env node
/**
 * Runs ONE Claude Agent SDK job inside the builder container (or on the host
 * for tool-less roles). The job arrives as JSON on stdin; events leave as
 * NDJSON on stdout. No API key lives here: the SDK talks to the gateway named
 * by ANTHROPIC_BASE_URL with a per-run nonce.
 *
 * Job: {
 *   prompt, appendSystemPrompt?, systemPrompt? ("preset" or a custom string),
 *   cwd?, model? (forced to deepseek-flash), tools?, disallowedTools?,
 *   maxTurns?, resume?, forkSession?, outputSchema? (draft-07 JSON schema),
 *   timeoutMs?, env?, policy?: {
 *     allowedWriteRoots?, allowedReadRoots?, denyBashPatterns?,
 *     typecheckOnEdit?, typecheckTimeoutMs?
 *   }
 * }
 */
import { spawn } from "node:child_process";
import { resolve as resolvePath, sep } from "node:path";

const MODEL = "deepseek-flash";
const emit = (value) => process.stdout.write(JSON.stringify(value) + "\n");

async function main() {
  const raw = await new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on("data", (chunk) => chunks.push(chunk));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
  let job;
  try {
    job = JSON.parse(raw);
  } catch (error) {
    emit({ type: "error", message: `job is not JSON: ${error.message}` });
    return 1;
  }
  const { query } = await import("@anthropic-ai/claude-agent-sdk");

  const cwd = job.cwd ?? process.cwd();
  const policy = job.policy ?? {};
  const allowedWriteRoots = (policy.allowedWriteRoots ?? [cwd]).map((p) => resolvePath(cwd, p));
  const allowedReadRoots = (policy.allowedReadRoots ?? [cwd]).map((p) => resolvePath(cwd, p));
  const denyBashPatterns = (policy.denyBashPatterns ?? ["\\bcurl\\b", "\\bwget\\b", "\\bnc\\b", "\\bssh\\b", "\\bdocker\\b"]).map((p) => new RegExp(p, "i"));

  const inside = (file, roots) => {
    if (typeof file !== "string" || file === "") return true;
    const full = resolvePath(cwd, file);
    return roots.some((root) => full === root || full.startsWith(root + sep));
  };
  const toolFilePath = (input) => input?.file_path ?? input?.path ?? input?.notebook_path;
  const isWrite = (name) => name === "Write" || name === "Edit" || name === "MultiEdit" || name === "NotebookEdit";

  const decide = (name, input) => {
    if (isWrite(name)) {
      if (!inside(toolFilePath(input), allowedWriteRoots)) return `writing outside the allowed files (${toolFilePath(input)})`;
      return undefined;
    }
    if (name === "Read" || name === "Glob" || name === "Grep") {
      if (!inside(toolFilePath(input), allowedReadRoots)) return `reading outside the workspace (${toolFilePath(input)})`;
      return undefined;
    }
    if (name === "Bash") {
      const command = String(input?.command ?? "");
      for (const pattern of denyBashPatterns) if (pattern.test(command)) return `command matches a denied pattern (${pattern.source})`;
      if (Array.isArray(policy.allowedBashPatterns) && policy.allowedBashPatterns.length > 0) {
        const allowed = policy.allowedBashPatterns.map((p) => new RegExp(p, "i"));
        if (!allowed.some((pattern) => pattern.test(command))) return `command is not one of the allowed commands (${policy.allowedBashPatterns.join(", ")})`;
      }
      return undefined;
    }
    return undefined;
  };

  const preToolUse = async (input) => {
    const name = input.tool_name;
    const toolInput = input.tool_input ?? {};
    const denied = decide(name, toolInput);
    emit({ type: "tool_pre", tool: name, input: summariseInput(name, toolInput), ...(denied ? { denied } : {}) });
    if (denied) {
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: `The harness refused this call: ${denied}.`,
        },
      };
    }
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } };
  };

  const postToolUse = async (input) => {
    const name = input.tool_name;
    const toolInput = input.tool_input ?? {};
    emit({ type: "tool_post", tool: name, input: summariseInput(name, toolInput) });
    if (policy.typecheckOnEdit !== false && isWrite(name) && process.env.TRP_TYPECHECK === "1") {
      const result = await runTypecheck(cwd, policy.typecheckTimeoutMs ?? 45_000);
      emit({ type: "typecheck", ok: result.ok, ms: result.ms });
      if (!result.ok) {
        return {
          hookSpecificOutput: {
            hookEventName: "PostToolUse",
            additionalContext: `Typecheck failed after your last edit (fix it before moving on):\n${result.output.slice(-3000)}`,
          },
        };
      }
    }
    return {};
  };

  const append = [job.appendSystemPrompt ?? "", projectInstructions(cwd)].filter((text) => text.trim() !== "").join("\n\n");
  const systemPrompt =
    typeof job.systemPrompt === "string" && job.systemPrompt !== "preset"
      ? { type: "custom", prompt: job.systemPrompt }
      : { type: "preset", preset: "claude_code", ...(append ? { append } : {}) };
  const tools = job.tools ?? ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "TodoWrite"];
  const disallowedTools = job.disallowedTools ?? ["WebFetch", "WebSearch", "Agent", "Skill", "NotebookEdit"];

  const controller = new AbortController();
  const timeoutMs = Number(job.timeoutMs ?? 20 * 60_000);
  const timer = setTimeout(() => controller.abort(new Error(`the agent job passed its ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);

  try {
    const options = {
      model: MODEL,
      cwd,
      env: { ...process.env, ...(job.env ?? {}) },
      settingSources: [],
      systemPrompt,
      tools,
      disallowedTools,
      // No bare allowedTools list: a bare name auto-approves the whole tool before canUseTool is
      // consulted. The PreToolUse hook decides every call (and logs it); canUseTool is the fallback.
      permissionMode: "default",
      canUseTool: async (_toolName, input) => ({ behavior: "allow", updatedInput: input }),
      hooks: {
        PreToolUse: [{ hooks: [preToolUse] }],
        PostToolUse: [{ hooks: [postToolUse] }],
      },
      maxTurns: Number(job.maxTurns ?? 60),
      persistSession: true,
      includePartialMessages: false,
      abortController: controller,
      ...(job.resume ? { resume: job.resume } : {}),
      ...(job.forkSession ? { forkSession: true } : {}),
      ...(job.outputSchema ? { outputFormat: { type: "json_schema", schema: job.outputSchema } } : {}),
    };
    let resultSeen = false;
    for await (const message of query({ prompt: job.prompt, options })) {
      if (message.type === "system") {
        if (message.subtype === "init") emit({ type: "system", subtype: "init", session_id: message.session_id, model: message.model, cwd: message.cwd });
      } else if (message.type === "assistant") {
        const blocks = message.message?.content ?? [];
        const texts = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
        const toolUses = blocks.filter((b) => b.type === "tool_use").map((b) => ({ name: b.name, input: summariseInput(b.name, b.input ?? {}) }));
        emit({ type: "assistant", ...(texts ? { text: clip(texts, 4000) } : {}), ...(toolUses.length ? { tools: toolUses } : {}) });
      } else if (message.type === "user") {
        const blocks = Array.isArray(message.message?.content) ? message.message.content : [];
        const results = blocks.filter((b) => b.type === "tool_result");
        if (results.length > 0) {
          emit({
            type: "tool_result",
            count: results.length,
            errors: results.filter((b) => b.is_error).length,
            chars: results.reduce((sum, b) => sum + String(b.content ?? "").length, 0),
          });
        }
      } else if (message.type === "result") {
        resultSeen = true;
        emit({
          type: "result",
          subtype: message.subtype,
          is_error: message.is_error,
          result: typeof message.result === "string" ? clip(message.result, 4000) : message.result,
          structured_output: message.structured_output,
          session_id: message.session_id,
          usage: message.usage,
          num_turns: message.num_turns,
          duration_ms: message.duration_ms,
          total_cost_usd: message.total_cost_usd,
        });
      } else {
        emit({ type: "message", kind: message.type });
      }
    }
    return resultSeen ? 0 : 1;
  } catch (error) {
    emit({ type: "error", message: controller.signal.aborted ? String(controller.signal.reason?.message ?? controller.signal.reason) : error instanceof Error ? error.message : String(error) });
    return 2;
  } finally {
    clearTimeout(timer);
  }
}

function projectInstructions(cwd) {
  // Claude Code reads CLAUDE.md from the workspace; AGENTS.md is the harness convention. Say that the
  // workspace's AGENTS.md is the project's rules file so the model reads it first.
  return `The project's rules and commands are in AGENTS.md in the working directory (${cwd}). Read it before you change anything.`;
}

function summariseInput(name, input) {
  if (!input || typeof input !== "object") return {};
  if (name === "Bash") return { command: clip(String(input.command ?? ""), 300) };
  const path = input.file_path ?? input.path ?? input.pattern ?? input.notebook_path;
  const out = {};
  if (path !== undefined) out.path = String(path);
  if (name === "Grep" && input.pattern !== undefined) out.pattern = clip(String(input.pattern), 100);
  if (name === "Glob" && input.pattern !== undefined) out.pattern = clip(String(input.pattern), 100);
  if (toolCallIsEdit(name)) out.bytes = JSON.stringify(input).length;
  return out;
}

function toolCallIsEdit(name) {
  return name === "Write" || name === "Edit" || name === "MultiEdit";
}

function clip(text, n) {
  return text.length > n ? `${text.slice(0, n)}…` : text;
}

function runTypecheck(cwd, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn("npm", ["run", "typecheck", "--silent"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const take = (chunk) => {
      output = (output + chunk.toString()).slice(-6000);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output, ms: Date.now() - started });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, output: String(error), ms: Date.now() - started });
    });
  });
}

main().then((code) => process.exit(code), (error) => {
  emit({ type: "error", message: error instanceof Error ? error.stack ?? error.message : String(error) });
  process.exit(1);
});
