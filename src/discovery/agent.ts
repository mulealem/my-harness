import { createSdkMcpServer, query, tool, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { MODEL } from "../config.js";
import type { Conversation } from "./conversation.js";
import { validateChange, validateExtraction } from "./spec.js";
import { CHANGES_SCHEMA, CHECKLIST, EXTRACTION_SCHEMA, type ChangeExtraction, type Extraction, type Mold, type WorldSpec, type WorldToolInfo } from "./types.js";

/**
 * The discovery agent: a Claude Agent SDK session on deepseek-flash whose
 * only tools are the client's world (view, tool list, ask_person, through an
 * in-process MCP server the harness controls). It has no filesystem or shell.
 * The harness owns the limits and the checks: every question is logged and
 * numbered, and the returned structured mold is rejected if any citation or
 * checklist verdict does not hold. Uncovered areas are sent back for another
 * round of questions before the mold is accepted.
 */

const BUILTINS = ["Read", "Write", "Edit", "MultiEdit", "Glob", "Grep", "Bash", "WebFetch", "WebSearch", "Task", "Agent", "NotebookEdit", "TodoWrite", "KillShell", "Skill"];
const WORLD_TOOLS = ["mcp__world__view", "mcp__world__list_tools", "mcp__world__ask_person", "mcp__world__read_client"];

/** Read-only lookups the discovery agent may perform on the client's practice copy. */
export const DISCOVERY_READ_TOOLS = [
  "policy_list",
  "policy_read",
  "kitchen_get_cutoffs",
  "helpdesk_search",
  "helpdesk_get_ticket",
  "orders_search",
  "orders_get",
  "orders_get_subscription",
  "payments_get",
  "teamchat_get_approval",
] as const;

export type ReadClientTool = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

const DISCOVERY_SYSTEM = [
  "You are a requirements analyst discovering what a client's people want built. You can read the client's public policy pages and practice-copy systems with read_client, and ask its people questions through ask_person.",
  "Read the client's own policy pages and authoritative system tools first, then ask people to confirm conflicts, fill gaps and explain exceptions.",
  "Each person knows only their own area. Ask the person whose role owns a topic; put a policy detail to the person who wrote or owns that policy, not to whoever asked for the software.",
  "Ask ONE named topic per question in the words of their work (for example a return window, late returns, a label fee, gifts, kits, identification). A question that lists several topics gets only one of them answered.",
  "If an answer only tells you what that person can talk about, repeats an earlier answer, or talks about something else, the area is still unsettled: change the concrete topic word, read the policy/service tool, or ask the right person; do not spend the budget repeating it.",
  "If a person plainly says they do not know, do not ask that person about that area again.",
  "Every rule you report must rest on an answer in the log: cite the exchange numbers whose answers state it. Never invent a rule, an amount, or a day nobody stated. Observations from policy pages and service tools go in api_notes, not rules.",
  "A tool description calling an action '(needs review)' is a tool annotation, not a rule that a person must approve it. Never invent an approval requirement or default approval flow for store credit, subscription changes or similar actions solely from that label; only a person's answer or a policy states who must approve what. Note the label in api_notes, and do not turn an unanswered area into a default approval requirement.",
].join(" ");

function hostEnv(gatewayUrl: string, gatewayToken: string): Record<string, string | undefined> {
  return {
    ...process.env,
    ANTHROPIC_BASE_URL: gatewayUrl,
    ANTHROPIC_AUTH_TOKEN: gatewayToken,
    ANTHROPIC_API_KEY: gatewayToken,
    ANTHROPIC_MODEL: MODEL,
    ANTHROPIC_DEFAULT_OPUS_MODEL: MODEL,
    ANTHROPIC_DEFAULT_SONNET_MODEL: MODEL,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: MODEL,
    CLAUDE_CODE_SUBAGENT_MODEL: MODEL,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_TELEMETRY: "1",
  };
}

function worldServer(view: WorldSpec, tools: WorldToolInfo[], conversation: Conversation, readTool?: ReadClientTool) {
  return createSdkMcpServer({
    name: "world",
    version: "1.0.0",
    tools: [
      tool("view", "The client's view: the brief, the clock, and the people (id, name, role).", {}, async () => ({
        content: [{ type: "text" as const, text: JSON.stringify(view) }],
      })),
      tool("list_tools", "The client's systems the software can call: every tool with its description and exact input fields.", {}, async () => ({
        content: [{ type: "text" as const, text: JSON.stringify(tools) }],
      })),
      tool(
        "ask_person",
        "Ask one of the client's people one question (at most 500 characters; at most 60 questions in all). Returns the exchange number, the question and the answer; a warning says when the answer repeated an earlier one.",
        { persona_id: z.string(), question: z.string() },
        async (args) => {
          try {
            const exchange = await conversation.ask(args.persona_id, args.question);
            return { content: [{ type: "text" as const, text: JSON.stringify(exchange) }] };
          } catch (error) {
            return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
          }
        },
      ),
      tool(
        "read_client",
        `Read one read-only client system tool on the practice copy (allowed: ${DISCOVERY_READ_TOOLS.join(", ")}). Use it for policy pages, authoritative rules (e.g. cutoffs), and to inspect the exact response shape and money units of sample records. Returns the tool's JSON answer.`,
        { tool: z.string(), arguments: z.record(z.string(), z.unknown()).optional() },
        async (args) => {
          if (!readTool) {
            return { isError: true, content: [{ type: "text" as const, text: "reading client tools is not available in this session" }] };
          }
          if (!(DISCOVERY_READ_TOOLS as readonly string[]).includes(args.tool)) {
            return {
              isError: true,
              content: [{ type: "text" as const, text: `${args.tool} is not a read-only practice tool; allowed: ${DISCOVERY_READ_TOOLS.join(", ")}` }],
            };
          }
          try {
            const result = await readTool(args.tool, (args.arguments ?? {}) as Record<string, unknown>);
            const text = JSON.stringify({ tool: args.tool, arguments: args.arguments ?? {}, result });
            return { content: [{ type: "text" as const, text: text.length > 12_000 ? `${text.slice(0, 12_000)}... [truncated]` : text }] };
          } catch (error) {
            return { isError: true, content: [{ type: "text" as const, text: `${args.tool} failed: ${error instanceof Error ? error.message : String(error)}` }] };
          }
        },
      ),
    ],
  });
}

interface QueryOutcome {
  structured?: unknown;
  subtype?: string;
  isError?: boolean;
  sessionId?: string;
  error?: string;
}

async function runQuery(input: {
  prompt: string;
  view: WorldSpec;
  tools: WorldToolInfo[];
  conversation: Conversation;
  readTool?: ReadClientTool;
  gatewayUrl: string;
  gatewayToken: string;
  schema: Record<string, unknown>;
  resume?: string;
  maxTurns: number;
  timeoutMs: number;
}): Promise<QueryOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("the discovery agent timed out")), input.timeoutMs);
  let outcome: QueryOutcome = {};
  try {
    for await (const message of query({
      prompt: input.prompt,
      options: {
        model: MODEL,
        cwd: process.cwd(),
        env: hostEnv(input.gatewayUrl, input.gatewayToken),
        settingSources: [],
        systemPrompt: { type: "preset", preset: "claude_code", append: DISCOVERY_SYSTEM },
        mcpServers: { world: worldServer(input.view, input.tools, input.conversation, input.readTool) },
        allowedTools: WORLD_TOOLS,
        disallowedTools: BUILTINS,
        permissionMode: "default",
        maxTurns: input.maxTurns,
        persistSession: true,
        includePartialMessages: false,
        outputFormat: { type: "json_schema", schema: input.schema },
        abortController: controller,
        ...(input.resume ? { resume: input.resume } : {}),
      },
    }) as AsyncIterable<SDKMessage>) {
      const candidate = message as unknown as { type?: string; session_id?: string };
      if (typeof candidate.session_id === "string") outcome.sessionId ??= candidate.session_id;
      if (candidate.type === "result") {
        const result = message as unknown as { subtype?: string; is_error?: boolean; structured_output?: unknown; session_id?: string };
        outcome = { ...outcome, subtype: result.subtype, isError: result.is_error, structured: result.structured_output, ...(result.session_id ? { sessionId: result.session_id } : {}) };
      }
    }
  } catch (error) {
    outcome.error = controller.signal.aborted ? String(controller.signal.reason?.message ?? "timed out") : error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
  }
  return outcome;
}

export interface DiscoveryAgentOptions {
  order: { order_id: string; client_name: string; request_text: string };
  view: WorldSpec;
  tools: WorldToolInfo[];
  conversation: Conversation;
  readTool?: ReadClientTool;
  preloadedReads?: { tool: string; result: unknown }[];
  gatewayUrl: string;
  gatewayToken: string;
  maxGapRounds?: number;
  timeoutMs?: number;
}

function discoveryPrompt(
  order: { client_name: string; request_text: string },
  view: WorldSpec,
  tools: WorldToolInfo[],
  conversation: Conversation,
  preloadedReads: { tool: string; result: unknown }[] = [],
): string {
  const preloaded = JSON.stringify(preloadedReads);
  return [
    `You are discovering what ${order.client_name} wants built, and why, by asking its people questions.`,
    "",
    "THE REQUEST",
    order.request_text,
    "",
    "THE CLIENT'S PEOPLE (ask them with ask_person: persona_id, question)",
    ...view.people.map((person) => `- ${person.id}: ${person.name}, ${person.role}`),
    ...(view.brief ? ["", "THE BRIEF FROM THE CLIENT'S WORLD", view.brief] : []),
    "",
    "THE CLIENT'S SYSTEMS THE SOFTWARE MAY CALL (names and descriptions; list_tools has the input fields)",
    ...tools.map((t) => `- ${t.name}: ${t.description}`),
    ...(preloadedReads.length
      ? [
          "",
          "CLIENT POLICY/SYSTEM READS ALREADY LOADED FROM THE PRACTICE COPY (record what matters in api_notes; pages can be out of date, confirm conflicts with the owner)",
          preloaded.length > 14_000 ? `${preloaded.slice(0, 14_000)}... [truncated; use read_client to read a page again]` : preloaded,
        ]
      : []),
    "",
    "HOW TO DISCOVER",
    `0. Before spending questions, read the client's own sources with read_client (allowed: ${DISCOVERY_READ_TOOLS.join(", ")}). Call policy_list, then policy_read for every page, and note each page's last-updated date; pages can be out of date, so confirm conflicts with the owner. Call kitchen_get_cutoffs or other authoritative lookup tools when they exist. Use read_client with sample ids when you have them to see exact response shapes and money units (minor integer units vs decimal strings). Record these observations in api_notes: {"tool": "<tool name>", "note": "exact fields, units, page date or conflict observed"}. Do not call write tools; read_client refuses them.`,
    "1. Ask the person whose role owns a topic; a policy detail goes to the person who owns that policy, not to whoever asked for the software.",
    "2. Ask ONE named topic per question, in the words of their work (for example: return window, late returns, defects, final sale, gifts, kits, identification, label fee, approval limit, daily summary). People answer a bundle with only one of its topics. Ask at most two questions per checklist area to any one person; use the terms that person's role owns. For money approvals ask the accounts owner in plain policy words: \"What is the approval limit for refunds and credits, and who approves above it?\" Ask separately about \"final sale\" and \"gift card\" order eligibility using those exact words; a question about monthly totals or generic refund rules is not an answer.",
    "3. Cover every area below, including the boundary of every number (the exact amount, the last day and the day after, the amount just above a limit). Aim to finish core questions by ~40-45 so at least 10 remain for gaps:",
    ...CHECKLIST.map((item) => `   - ${item.area}: ${item.ask}`),
    '4. An answer that talks about something else, repeats an earlier answer, or only says what to ask that person about ("ask me about ..."), is not an answer: change the concrete term, read the policy/service tool, or ask the right person. Do not ask the same person the same area again after a plain "I do not know".',
    '5. Ask the systems/IT person what each kind of delivery carries in its payload, what to call to read the rest of a request and what that returns, and what the client\'s tools do.',
    `6. You have at most 60 questions in all (${conversation.asked} asked so far), a per-person budget, and 500 characters per question. Near-duplicate questions are refused before they reach the person. Every exchange is returned with a number.`,
    "",
    "WHEN DONE",
    "Return the structured document: what_it_does; rules (each a single plain sentence with cited exchange numbers whose answers state it); facts (style, channels, success measures, what arrives, how the systems fail); api_notes (observations from policy pages and practice tools, including response field shapes, money units and stale-page conflicts); style {reply, sign_off}; channels; success_measures; coverage for EVERY checklist area (covered with cited answers; missing with a short question and the persona_id of the person to ask; unanswered only for a plain refusal by the owner); defaults only where nobody answered.",
    "Rules must rest on answers; cite only numbers in the log. Never invent a rule, amount, day or name nobody stated. Policy pages are observations in api_notes unless a person confirms them as a rule.",
  ].join("\n");
}

export async function runDiscoveryAgent(opts: DiscoveryAgentOptions): Promise<Extraction> {
  const maxGapRounds = opts.maxGapRounds ?? 2;
  const timeoutMs = opts.timeoutMs ?? Number(process.env.DISCOVERY_TIMEOUT_MS ?? 8 * 60_000);
  const maxTurns = Number(process.env.DISCOVERY_MAX_TURNS ?? 45);
  let resume: string | undefined;
  let prompt = discoveryPrompt(opts.order, opts.view, opts.tools, opts.conversation, opts.preloadedReads);
  let extraction: Extraction | undefined;
  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= 3 && !extraction; attempt++) {
    const outcome = await runQuery({ prompt, view: opts.view, tools: opts.tools, conversation: opts.conversation, readTool: opts.readTool, gatewayUrl: opts.gatewayUrl, gatewayToken: opts.gatewayToken, schema: EXTRACTION_SCHEMA, resume, maxTurns, timeoutMs });
    resume = outcome.sessionId ?? resume;
    if (outcome.error) throw new Error(`the discovery agent did not finish: ${outcome.error}`);
    if (outcome.subtype !== "success" || outcome.isError || outcome.structured === undefined) {
      throw new Error(`the discovery agent did not answer with a structured document (subtype ${outcome.subtype ?? "none"})`);
    }
    const checked = validateExtraction(outcome.structured, opts.conversation.exchanges);
    if (checked.value) extraction = checked.value;
    else {
      lastErrors = checked.errors;
      prompt = [
        "The harness rejected your structured answer. The problems:",
        ...lastErrors.map((error) => `- ${error}`),
        "",
        "Use ask_person if an answer is missing or was never obtained, then return a corrected, complete structured document (every rule, fact and checklist area). Cite only exchange numbers in the log.",
      ].join("\n");
    }
  }
  if (!extraction) throw new Error(`discovery did not produce a valid reading: ${lastErrors.join("; ").slice(0, 1200)}`);

  for (let round = 0; round < maxGapRounds; round++) {
    const missing = extraction.coverage.filter((entry) => entry.status === "missing" && entry.question?.trim() && entry.persona_id?.trim());
    if (missing.length === 0 || opts.conversation.asked >= 60) break;
    const before = opts.conversation.asked;
    const gapPrompt = [
      "Some areas of the checklist are still missing. Use ask_person (one named topic per question, to the person whose role owns it) for each, then return the complete updated structured document (all earlier rules and facts plus any new ones, each citing its exchange number).",
      ...missing.map((entry) => `- ${entry.area}: ask ${entry.persona_id}: "${entry.question}"`),
    ].join("\n");
    const outcome = await runQuery({ prompt: gapPrompt, view: opts.view, tools: opts.tools, conversation: opts.conversation, readTool: opts.readTool, gatewayUrl: opts.gatewayUrl, gatewayToken: opts.gatewayToken, schema: EXTRACTION_SCHEMA, resume, maxTurns, timeoutMs });
    resume = outcome.sessionId ?? resume;
    if (outcome.error || outcome.subtype !== "success" || outcome.structured === undefined) break;
    const checked = validateExtraction(outcome.structured, opts.conversation.exchanges);
    if (!checked.value) break;
    extraction = checked.value;
    if (opts.conversation.asked === before) break;
  }
  return extraction;
}

export interface ChangeAgentOptions {
  order: { order_id: string; client_name: string; request_text: string };
  previous: Mold;
  view: WorldSpec;
  tools: WorldToolInfo[];
  conversation: Conversation;
  readTool?: ReadClientTool;
  gatewayUrl: string;
  gatewayToken: string;
  timeoutMs?: number;
}

export async function runChangeAgent(opts: ChangeAgentOptions): Promise<ChangeExtraction> {
  const timeoutMs = opts.timeoutMs ?? Number(process.env.DISCOVERY_TIMEOUT_MS ?? 8 * 60_000);
  const prompt = [
    `A client sent a change order for a product already live, built from the rules below. Say exactly which rules change and how.`,
    "",
    "THE CHANGE ORDER",
    opts.order.request_text,
    "",
    "THE CURRENT RULES",
    ...opts.previous.rules.map((rule) => `- ${rule.id}${rule.client_ref ? ` (client's ${rule.client_ref})` : ""}: ${rule.text}`),
    "",
    "",
    "THE CLIENT'S SYSTEMS (tools the product may call; exact names and field names)",
    ...opts.tools.map((tool) => {
      const schema = (tool.input_schema ?? {}) as { properties?: Record<string, unknown>; required?: string[] };
      const fields = Object.keys(schema.properties ?? {});
      const required = new Set(schema.required ?? []);
      return `- ${tool.name}: ${tool.description}${fields.length ? ` (fields: ${fields.map((name) => `${name}${required.has(name) ? "" : "?"}`).join(", ")})` : ""}`;
    }),
    "",
    "GIVE",
    "- changes: one for each rule affected. rule_id is the rule's id when an existing rule changes, or \"\" for a rule the order adds. new_text is the rule as it now reads, complete in itself, keeping every number, day and amount exactly as the order states it. cited_quote is words taken exactly from the change order that the change rests on.",
    "- Rules that state one limit together must move together: when a rule about 'above $X' has a companion about 'exactly $X' and the order changes X, give a change for BOTH rules so no rule keeps the old number.",
    '- If something the software must know is genuinely unclear, you may ask the client\'s people one short question with ask_person. Otherwise return the structured document.',
    "- Rules the order does not mention do not change; do not return them.",
    "",
    "RUNTIME DIRECTIVES (optional; apply a simple extra action to the live product immediately while the full rebuild runs)",
    "- If the order adds an extra action on the client's systems after the product already does something successfully (for example, after every refund post a message in a named channel, or after every credit send a notice), emit a directive with kind \"after_tool\": after_tool is the exact existing tool the product calls (e.g. a payment/refund/credit tool), call_tool is the exact tool to call after it succeeds, and arguments are the call_tool arguments.",
    "- Every argument value is a string template. It may contain placeholders: {{order_id}}, {{ticket_id}}, {{idempotency_key}}, {{amount}} (the original amount value), {{amount_dollars}} (the amount formatted as dollars to 2 decimals), {{reason}}, {{product_id}}, and any field of the original tool call. An argument that is exactly one placeholder keeps the original value's type.",
    "- Use the exact tool and field names listed above; a call_tool that changes something needs its idempotency_key field, for example \"change-hook-{{idempotency_key}}\".",
    "- Do NOT emit a directive for changes to policy rules, amounts, windows, thresholds, fees or wording; those belong in the rebuilt new version. Emit directives ONLY for an extra action triggered by a successful existing tool call.",
    '- Include "directives": [] when there are none.',
  ].join("\n");
  let resume: string | undefined;
  let current = prompt;
  let lastErrors: string[] = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const outcome = await runQuery({ prompt: current, view: opts.view, tools: opts.tools, conversation: opts.conversation, readTool: opts.readTool, gatewayUrl: opts.gatewayUrl, gatewayToken: opts.gatewayToken, schema: CHANGES_SCHEMA, resume, maxTurns: 20, timeoutMs });
    resume = outcome.sessionId ?? resume;
    if (outcome.error) throw new Error(`the change reading did not finish: ${outcome.error}`);
    if (outcome.subtype !== "success" || outcome.isError || outcome.structured === undefined) throw new Error(`the change reading did not answer with a structured document (subtype ${outcome.subtype ?? "none"})`);
    const checked = validateChange(outcome.structured, opts.order.request_text, opts.previous, opts.tools);
    if (checked.value) return checked.value;
    lastErrors = checked.errors;
    current = ["The harness rejected your change reading. The problems:", ...lastErrors.map((error) => `- ${error}`), "", "Return a corrected complete structured document."].join("\n");
  }
  throw new Error(`the change reading was not valid: ${lastErrors.join("; ").slice(0, 1000)}`);
}
