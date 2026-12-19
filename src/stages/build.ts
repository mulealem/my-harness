import { MODEL } from "../config.js";
import type { AgentDriver } from "../agent/driver.js";
import { generateRepoMap } from "../agent/repoMap.js";
import type { Ledger } from "../ledger/ledger.js";
import type { ProductHome } from "../product/home.js";
import type { RunResult } from "../util/proc.js";
import { clip } from "../util/fs.js";

/**
 * The build loop. One builder session (Claude Agent SDK inside the builder
 * container, deepseek-flash) works through the open issues; the harness — not
 * the builder — runs the product's tests after every attempt, commits only
 * when they pass and something changed, closes the issue, refreshes the repo
 * map and carries the session to the next issue.
 */
export interface BuildOptions {
  home: ProductHome;
  order: { run_id: string; order_id: string; product_id: string; client_name: string };
  ledger: Ledger;
  driver: AgentDriver;
  runTests: (productDir: string) => Promise<RunResult>;
  issueNumbers: number[];
  session?: string;
  maxAttempts?: number;
  timeoutMs?: number;
}

export interface BuildReport {
  built: number[];
  commits: string[];
  session?: string;
  attempts: number;
}

const BUILDER_TOOLS = ["Read", "Write", "Edit", "MultiEdit", "Glob", "Grep", "Bash", "TodoWrite"];
const BUILDER_DISALLOWED = ["WebFetch", "WebSearch", "Agent", "Skill", "NotebookEdit", "Task"];

function firstAct(text: string): string {
  return clip(text.split("\n").filter((line) => line.trim() !== "").slice(0, 12).join(" | "), 800);
}

export async function buildIssues(opts: BuildOptions): Promise<BuildReport> {
  const maxAttempts = opts.maxAttempts ?? 4;
  const timeoutMs = opts.timeoutMs ?? Number(process.env.BUILDER_TIMEOUT_MS ?? 25 * 60_000);
  const report: BuildReport = { built: [], commits: [], session: opts.session, attempts: 0 };
  let session = opts.session;

  for (const number of opts.issueNumbers) {
    const issue = (await opts.home.issues()).find((candidate) => candidate.number === number);
    if (!issue) throw new Error(`implement: there is no issue #${number}`);
    if (issue.status === "closed") continue;
    const issueText = await opts.home.issueText(number);
    let lastOutput = "";
    let lastReason = "";
    let done = false;

    const firstPrompt = [
      `Implement issue #${number} of the product ${opts.home.productId} for ${opts.order.client_name}.`,
      "Work in the current directory (the product repository). Read AGENTS.md first, then REPO_MAP.md and the files you need.",
      "",
      "THE ISSUE, AS THE PRODUCT RECORDS IT",
      issueText,
      "",
      "HOW TO GO ABOUT IT",
      "- Read a file before editing it. Use Edit with a unique old_string for a change to an existing file; Write for a new file or a whole rewrite.",
      "- Deliver every behaviour in the issue as plain deterministic code, with tests that check the boundaries on both sides of every number.",
      "- Call the client's tools only as AGENTS.md lists them: exact tool names, exact fields, the units the tool states. The world refuses fields it does not list.",
      "- Make response parsing tolerant: explicit payload/response ids are used directly (even short forms like O-1005), optional flags default when absent, and a missing nonessential field never throws an HTTP 500. Never call an effect on a guess when a required fact is genuinely absent.",
      "- Treat every default in mold/MOLD.md as binding. Move no label or money before a customer choice or approval is settled; implement rejection paths with the stated default status. Late-return credit-or-exchange offers wait for the customer's choice. Approval limits apply to the whole ticket total, never split payouts. Keep safety screening narrow (actual injury/danger/legal threat, not blisters or fit complaints), don't treat missing parts as altered, and prorate kit-part returns by the part's list-price share.",
      "- A delivery payload may carry only identifiers: read the rest through the tool AGENTS.md says returns it, and use its text as the customer's words before reading intent.",
      "- Missing/spoiled claim quantities come from the customer's words: use `statedItemQuantity` or equivalent (a stated count, else 1 unit); never use the order line's full qty for an unspecified missing item. Recognize `photo attached` in text as a provided photo (`photoProvided`; negative wording wins). Match shorter item words to the unique line (`fish` -> `fish pie`, `lunches` -> `office lunch`) and a nameless allergen complaint to the line carrying that allergen. Handle whole-box non-delivery as a full-order refund, but `refund whole box, a meal was missing` as an item-price claim. Cap refunds at remaining balance instead of refusing the ticket. On `channel_unknown` for a teamchat approval/post, retry with/without the leading `#`. Reports of a delivered meal containing a declared allergen are item claims, not no-action handoffs. Do not require approval for store credit unless a rule/person says so; `(needs review)` in a tool description is not a person approval rule.",
      "- Run `npm run typecheck` and `npm test` and fix every failure. Never weaken or delete a test to make it pass.",
      "- Change only under src/ and test/ (and README.md if a statement there would become untrue).",
      "",
      "WHEN DONE",
      "Finish with one short paragraph saying what you changed and which tests cover it.",
    ].join("\n");

    for (let attempt = 1; attempt <= maxAttempts && !done; attempt++) {
      const repair = lastOutput !== "";
      const prompt = attempt === 1 ? firstPrompt : repair
        ? [
            `The harness ran \`npm test\` on the repository after your last work and it failed. Fix the code or tests so the issue's behaviours hold and the tests pass.`,
            "",
            "THE TEST OUTPUT (as it last failed)",
            clip(lastOutput, 6000),
            "",
            "Continue from where you left off; change only what the failure needs; never weaken a test that states what the client's people said.",
            "When `npm test` passes, finish with a short paragraph saying what changed.",
          ].join("\n")
        : [
            `Your last run did not finish issue #${number}: ${lastReason || "it stopped without an answer"}.`,
            "The repository is as you left it. Continue implementing the issue below; read AGENTS.md and REPO_MAP.md if you need them.",
            "",
            "THE ISSUE",
            issueText,
            "",
            "Finish the work, run `npm test`, and end with a short paragraph saying what changed.",
          ].join("\n");

      const job = await opts.driver.run({
        role: "builder",
        mode: "container",
        prompt,
        productId: opts.home.productId,
        productDir: opts.home.dir,
        ...(session ? { resume: session } : {}),
        tools: BUILDER_TOOLS,
        disallowedTools: BUILDER_DISALLOWED,
        policy: {
          allowedWriteRoots: ["/work/src", "/work/test", "/work/README.md", "/work/docs", "/work/mold", "/work/AGENTS.md"],
          allowedReadRoots: ["/work"],
          typecheckOnEdit: true,
        },
        maxTurns: Number(process.env.BUILDER_MAX_TURNS ?? 160),
        timeoutMs,
        purpose: "implement",
      });
      report.attempts++;
      const toolEvents = job.events.filter((event) => event.type === "tool_pre");
      for (const event of toolEvents) {
        await opts.ledger.append("tool_calls.jsonl", {
          stage: "implement",
          role: "builder",
          issue: number,
          attempt,
          tool: event.tool,
          input: event.input,
          denied: event.denied ?? undefined,
          product_id: opts.order.product_id,
          order_id: opts.order.order_id,
          run_id: opts.order.run_id,
        });
      }
      await opts.ledger.append("stages.jsonl", {
        stage: "implement",
        role: "builder",
        issue: number,
        attempt,
        outcome: job.ok ? "pass" : "fail",
        subtype: job.subtype,
        session_id: job.sessionId,
        num_turns: job.numTurns,
        duration_ms: job.durationMs,
        tool_calls: toolEvents.length,
        summary: job.error ?? clip(job.text, 300),
        product_id: opts.order.product_id,
        order_id: opts.order.order_id,
        run_id: opts.order.run_id,
      });

      if (!job.ok) {
        lastReason = job.error ?? "the builder stopped without an answer";
        session = undefined;
        lastOutput = "";
        continue;
      }
      session = job.sessionId ?? session;

      const tests = await opts.runTests(opts.home.dir);
      if (tests.code !== 0) {
        lastOutput = `${tests.stdout}\n${tests.stderr}`.trim();
        lastReason = `the product's tests fail (exit ${tests.code}): ${firstAct(lastOutput)}`;
        await opts.ledger.append("stages.jsonl", { stage: "implement-test", issue: number, attempt, outcome: "fail", exit_code: tests.code, summary: firstAct(lastOutput), product_id: opts.order.product_id, order_id: opts.order.order_id, run_id: opts.order.run_id });
        continue;
      }
      if (!(await opts.home.hasChanges())) {
        lastReason = "the tests pass but nothing in the product changed";
        lastOutput = "";
        continue;
      }
      const commit = await opts.home.commitAll(issue.title, {
        runId: opts.order.run_id,
        orderId: opts.order.order_id,
        stage: "implement",
        harness: "claude-agent-sdk",
        model: MODEL,
        issue: number,
      });
      await opts.home.closeIssue(number, commit);
      await generateRepoMap(opts.home.dir);
      await opts.home.commitAll(`Close issue #${number} and refresh the repo map`, {
        runId: opts.order.run_id,
        orderId: opts.order.order_id,
        stage: "implement",
        harness: "claude-agent-sdk",
        model: MODEL,
      });
      await opts.ledger.append("stages.jsonl", { stage: "implement", role: "builder", issue: number, attempt, outcome: "pass", commit, summary: clip(job.text, 400), product_id: opts.order.product_id, order_id: opts.order.order_id, run_id: opts.order.run_id });
      report.built.push(number);
      report.commits.push(commit);
      done = true;
      lastOutput = "";
    }
    if (!done) {
      report.session = session;
      throw new Error(`implement: issue #${number} (${issue.title}) is not built after ${maxAttempts} attempts: ${lastReason}`);
    }
  }
  report.session = session;
  return report;
}
