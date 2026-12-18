import { z } from "zod";
import { MODEL } from "../config.js";
import type { AgentDriver } from "../agent/driver.js";
import type { Ledger } from "../ledger/ledger.js";
import type { Mold, WorldSpec } from "../discovery/types.js";
import type { ProductHome } from "../product/home.js";
import { writeJsonAtomic } from "../util/fs.js";
import { issueBody, servicesBrief } from "./docs.js";

/**
 * The architect: a read-only Claude Agent SDK session (deepseek-flash) that
 * turns the mold and the world into an ordered plan of small issues — types
 * and interfaces first, then pure rules, then effects, flow and tests. The
 * harness checks that every stated rule is covered and every file is one a
 * builder may change, writes the issues and commits them.
 */
const IssueSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
  rule_ids: z.array(z.string()),
  behaviours: z.array(z.string().min(1)).min(1),
  files: z.array(z.string().min(1)),
  tests: z.array(z.object({ name: z.string().min(1), given: z.string(), when: z.string(), then: z.string() })),
});
const PlanSchema = z.object({ architecture: z.string(), issues: z.array(IssueSchema).min(1).max(14) });
export type Plan = z.infer<typeof PlanSchema>;

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    architecture: { type: "string" },
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          body: { type: "string" },
          rule_ids: { type: "array", items: { type: "string" } },
          behaviours: { type: "array", items: { type: "string" } },
          files: { type: "array", items: { type: "string" } },
          tests: {
            type: "array",
            items: {
              type: "object",
              properties: { name: { type: "string" }, given: { type: "string" }, when: { type: "string" }, then: { type: "string" } },
              required: ["name", "given", "when", "then"],
              additionalProperties: false,
            },
          },
        },
        required: ["title", "body", "rule_ids", "behaviours", "files", "tests"],
        additionalProperties: false,
      },
    },
  },
  required: ["architecture", "issues"],
  additionalProperties: false,
} as const;

function checkPlan(raw: unknown, mold: Mold, requiredRuleIds: string[]): { plan?: Plan; errors: string[] } {
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) return { errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  const plan = parsed.data;
  const errors: string[] = [];
  const ruleIds = new Set(mold.rules.map((rule) => rule.id));
  for (const issue of plan.issues) {
    for (const id of issue.rule_ids) if (!ruleIds.has(id)) errors.push(`issue "${issue.title}" names rule ${id}, which the mold does not have`);
    for (const file of issue.files) {
      if (!/^(src|test)\/[A-Za-z0-9_./-]+$/.test(file) && file !== "README.md") errors.push(`issue "${issue.title}" touches ${file}: builders change only src/, test/ and README.md`);
    }
    if (issue.behaviours.length > 6) errors.push(`issue "${issue.title}" has ${issue.behaviours.length} behaviours: keep each issue small (at most 6 behaviours, one responsibility)`);
  }
  for (const id of requiredRuleIds) {
    if (!plan.issues.some((issue) => issue.rule_ids.includes(id))) errors.push(`no issue delivers rule ${id}: every rule the order states or changes must be delivered`);
  }
  return errors.length > 0 ? { errors } : { plan, errors: [] };
}

export interface ArchitectOptions {
  home: ProductHome;
  mold: Mold;
  world: WorldSpec;
  driver: AgentDriver;
  ledger: Ledger;
  order: { run_id: string; order_id: string };
  /** For a change: only these rules must be covered and only they are planned. */
  changedRuleIds?: string[];
  previousPlan?: unknown;
}

export async function runArchitect(opts: ArchitectOptions): Promise<Plan> {
  const repoMap = await opts.home.readFile("REPO_MAP.md").catch(() => "(no repo map)");
  const agents = await opts.home.readFile("AGENTS.md").catch(() => "");
  const change = opts.changedRuleIds !== undefined;
  const required = change ? opts.changedRuleIds! : opts.mold.rules.map((rule) => rule.id);
  const planShape = [
    "GIVE one JSON document with `architecture` (a short description of modules, data types and how a delivery flows) and `issues` in build order.",
    change
      ? `Plan ONLY the change: issues for the behaviours that rest on these changed rules (${required.join(", ")}). From one to four issues, each small.`
      : `Make ${Math.max(2, Math.min(8, Math.ceil(opts.mold.rules.length / 3)))} issues, each small: one responsibility, at most 6 behaviours, one to four files, with tests to carry for every number and boundary. Order them by dependency: contract/domain types first, then pure rule functions, then reading a request into facts (intent), then effects on the client's systems, then the delivery flow and customer replies, then any routine or scheduled work.`,
    "Each issue: title; body (exactly what to build, naming the files, functions, types and the exact contract between modules); rule_ids it delivers; behaviours (each a single checkable statement, including both sides of every number boundary: at the threshold and one unit either side); files it touches under src/ or test/ (and README.md if needed); tests to carry (name, given, when, then).",
    "Where the work allows, keep each issue's files to itself. Every rule that is stated or changed must appear in some issue's rule_ids.",
    "Any issue touching src/flow.ts, src/world.ts or src/effects.ts must say to call the client's tools with the exact names, fields and units in AGENTS.md.",
  ].join(" ");
  const prompt = [
    change ? `You are planning a CHANGE to the product ${opts.home.productId} for ${opts.mold.client}.` : `You are planning the build of ${opts.home.productId} for ${opts.mold.client} from its mold and the client's world.`,
    "",
    "THE MOLD: what the client asked for and what their people said, rule by rule",
    `What it does: ${opts.mold.what_it_does}`,
    ...opts.mold.rules.map((rule) => `- ${rule.id}${rule.client_ref ? ` (client's ${rule.client_ref})` : ""} [${rule.status}]: ${rule.text}`),
    "",
    "FACTS FROM DISCOVERY",
    ...(opts.mold.facts.length ? opts.mold.facts.map((fact) => `- ${fact}`) : ["- (none)"]),
    ...(opts.mold.api_notes?.length ? ["", "API OBSERVATIONS FROM DISCOVERY (response shapes, money units, stale policy pages)", ...opts.mold.api_notes.map((note) => `- ${note}`)] : []),
    "",
    "THE CLIENT'S SYSTEMS (names and descriptions; exact fields are in AGENTS.md)",
    ...opts.world.tools.map((toolInfo) => `- ${toolInfo.name}: ${toolInfo.description}`),
    ...(change && opts.previousPlan ? ["", "THE EXISTING PLAN", JSON.stringify(opts.previousPlan).slice(0, 6000)] : []),
    "",
    "THE PRODUCT AS IT STANDS: the app kit and its signatures (REPO_MAP.md)",
    "```",
    repoMap,
    "```",
    "",
    "THE PROJECT RULES (AGENTS.md)",
    "```",
    agents.slice(0, 8000),
    "```",
    "",
    planShape,
  ].join("\n");

  let lastErrors: string[] = [];
  let current = prompt;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const job = await opts.driver.run({
      role: "architect",
      mode: "host",
      prompt: current,
      cwd: opts.home.dir,
      productDir: opts.home.dir,
      tools: ["Read", "Glob", "Grep"],
      disallowedTools: ["Write", "Edit", "MultiEdit", "Bash", "NotebookEdit", "WebFetch", "WebSearch", "Task", "Agent", "TodoWrite"],
      policy: { allowedReadRoots: [opts.home.dir], allowedWriteRoots: [] },
      outputSchema: PLAN_SCHEMA as unknown as Record<string, unknown>,
      maxTurns: 20,
      timeoutMs: 8 * 60_000,
      appendSystemPrompt: "You are a software architect. Read the repo map and any file you need, then answer with the structured plan only. Plan small issues one builder can finish in one focused session.",
    });
    await opts.ledger.append("stages.jsonl", { stage: change ? "change-plan" : "plan", role: "architect", attempt, outcome: job.ok ? "pass" : "fail", subtype: job.subtype, summary: job.error ?? job.text.slice(0, 300), session_id: job.sessionId, product_id: opts.home.productId, order_id: opts.order.order_id, run_id: opts.order.run_id });
    if (!job.ok) {
      lastErrors = [job.error ?? "the architect did not answer"];
      current = `${prompt}\n\nThe previous run failed: ${lastErrors[0]}. Answer with the structured plan.`;
      continue;
    }
    const checked = checkPlan(job.structured, opts.mold, required);
    if (checked.plan) return checked.plan;
    lastErrors = checked.errors;
    current = `${prompt}\n\nThe harness rejected your plan:\n${lastErrors.map((e) => `- ${e}`).join("\n")}\nFix these and answer with the complete corrected plan.`;
  }
  throw new Error(`the architect did not produce a valid plan: ${lastErrors.join("; ").slice(0, 1200)}`);
}

/** Writes the architecture, the plan JSON, the issue files, and commits them. */
export async function savePlan(opts: { home: ProductHome; mold: Mold; plan: Plan; ledger: Ledger; order: { run_id: string; order_id: string }; change?: boolean }): Promise<{ issues: number[] }> {
  await opts.home.writeFile(opts.change ? "docs/PLAN-CHANGE.json" : "docs/PLAN.json", JSON.stringify({ issues: opts.plan.issues }, null, 2));
  await opts.home.writeFile("docs/ARCHITECTURE.md", `${opts.plan.architecture}\n`);
  const numbers: number[] = [];
  for (const planned of opts.plan.issues) {
    const number = await opts.home.createIssue({
      title: planned.title,
      body: issueBody(planned, opts.mold),
      runId: opts.order.run_id,
      orderId: opts.order.order_id,
      stage: opts.change ? "plan (change)" : "plan",
    });
    numbers.push(number);
  }
  const commit = await opts.home.commitAll(opts.change ? `Plan the change: ${numbers.length} issues` : `Plan the build: ${numbers.length} issues`, {
    runId: opts.order.run_id,
    orderId: opts.order.order_id,
    stage: opts.change ? "plan-change" : "plan",
    harness: "claude-agent-sdk",
    model: MODEL,
  });
  await opts.ledger.append("stages.jsonl", { stage: opts.change ? "change-plan" : "plan", role: "architect", outcome: "pass", summary: `${numbers.length} issues: ${numbers.map((n) => `#${n}`).join(", ")}`, commit, product_id: opts.home.productId, order_id: opts.order.order_id, run_id: opts.order.run_id });
  return { issues: numbers };
}

export function planPromptHelpers(mold: Mold, world: WorldSpec): string {
  return `The client's tools:\n${servicesBrief(world.tools)}\n\nRules:\n${mold.rules.map((r) => `${r.id}: ${r.text}`).join("\n")}`;
}

export async function writePlanFile(home: ProductHome, name: string, value: unknown): Promise<void> {
  await writeJsonAtomic(`${home.dir}/${name}`, value);
}
