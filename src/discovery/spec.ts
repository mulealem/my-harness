import { z } from "zod";
import type { ChangeExtraction, Exchange, Extraction, Mold, MoldRule, WorldToolInfo } from "./types.js";
import { CHECKLIST } from "./types.js";

const Citation = z.array(z.number().int());
export const ExtractionSchema = z.object({
  what_it_does: z.string(),
  rules: z.array(z.object({ text: z.string().min(1), client_ref: z.string().optional(), cited: Citation })),
  facts: z.array(z.object({ about: z.string().optional(), text: z.string().min(1), cited: Citation })),
  style: z.object({ reply: z.string(), sign_off: z.string().optional() }),
  channels: z.array(z.string()),
  success_measures: z.array(z.string()),
  coverage: z.array(
    z.object({
      area: z.string(),
      status: z.enum(["covered", "missing", "unanswered"]),
      cited: Citation,
      question: z.string().optional(),
      persona_id: z.string().optional(),
    }),
  ),
  defaults: z.array(z.object({ need: z.string(), default: z.string(), reason: z.string() })),
  api_notes: z.array(z.object({ tool: z.string().min(1), note: z.string().min(1) })).optional(),
});

function validAnswer(exchanges: Exchange[], n: number): Exchange | undefined {
  const exchange = exchanges.find((candidate) => candidate.n === n);
  return exchange && !exchange.error && exchange.answer.trim() !== "" ? exchange : undefined;
}

/**
 * The harness's checks on a reading: it parses, every checklist area has a
 * verdict, every citation names an answer the log holds, rules and facts rest
 * on at least one real answer, and a covered area cites one.
 */
export function validateExtraction(raw: unknown, exchanges: Exchange[]): { value?: Extraction; errors: string[] } {
  const parsed = ExtractionSchema.safeParse(raw);
  if (!parsed.success) return { errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  const value = parsed.data as Extraction;
  const errors: string[] = [];
  const areas = new Map<string, string>(CHECKLIST.map((item) => [item.area.toLowerCase(), item.area]));
  const seen = new Set<string>();
  for (const entry of value.coverage) {
    const canonical = areas.get(entry.area.trim().toLowerCase());
    if (!canonical) errors.push(`coverage names an unknown area "${entry.area}"; the areas are: ${CHECKLIST.map((item) => item.area).join("; ")}`);
    else {
      entry.area = canonical;
      seen.add(canonical);
    }
    if (entry.status === "covered" && !entry.cited.some((n) => validAnswer(exchanges, n) !== undefined)) {
      errors.push(`coverage "${entry.area}" is covered but cites no real answer`);
    }
    if (entry.status === "missing" && (!entry.question?.trim() || !entry.persona_id?.trim())) {
      errors.push(`coverage "${entry.area}" is missing: it needs a question and the persona_id of the person to ask`);
    }
  }
  for (const item of CHECKLIST) if (!seen.has(item.area)) errors.push(`coverage has no verdict for "${item.area}"`);
  for (const entry of [...value.coverage, ...value.rules, ...value.facts]) {
    for (const n of entry.cited) if (!exchanges.some((exchange) => exchange.n === n)) errors.push(`citation [${n}] names no question in the log (the log has 1..${exchanges.length})`);
  }
  for (const rule of value.rules) if (!rule.cited.some((n) => validAnswer(exchanges, n) !== undefined)) errors.push(`rule "${rule.text.slice(0, 60)}" cites no real answer; cite the answer it rests on`);
  for (const fact of value.facts) if (!fact.cited.some((n) => validAnswer(exchanges, n) !== undefined)) errors.push(`fact "${fact.text.slice(0, 60)}" cites no real answer`);
  return errors.length > 0 ? { errors } : { value, errors: [] };
}

/** The mold from a checked reading: rule ids are the harness's (R1, R2, ...); sources name the cited answer. */
export function buildMold(input: { order_id: string; product_id: string; client: string; request: string }, extraction: Extraction, exchanges: Exchange[]): Mold {
  const rules: MoldRule[] = extraction.rules.map((rule, index) => {
    const id = `R${index + 1}`;
    const ref = rule.client_ref?.trim() ? { client_ref: rule.client_ref.trim() } : {};
    const support = rule.cited.map((n) => validAnswer(exchanges, n)).find((exchange) => exchange !== undefined);
    if (support) {
      return {
        id,
        text: rule.text,
        source: { kind: "person", persona: support.persona_id, question: support.question, answer: support.answer },
        status: "stated",
        ...ref,
      };
    }
    return { id, text: rule.text, source: { kind: "default" }, status: "default", default_reason: "no logged answer supports it", ...ref };
  });
  return {
    version: 1,
    product_id: input.product_id,
    client: input.client,
    request: input.request,
    what_it_does: extraction.what_it_does,
    rules,
    facts: extraction.facts.map((fact) => (fact.about ? `${fact.about}: ${fact.text}` : fact.text)),
    style: { reply: extraction.style.reply, ...(extraction.style.sign_off ? { sign_off: extraction.style.sign_off } : {}) },
    channels: extraction.channels,
    success_measures: extraction.success_measures,
    coverage: extraction.coverage,
    defaults: extraction.defaults,
    questions_asked: Math.max(0, ...exchanges.map((exchange) => exchange.n)),
    history: [],
    ...(extraction.api_notes?.length ? { api_notes: extraction.api_notes.map((note) => `${note.tool}: ${note.note}`) } : {}),
  };
}

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9$%]+/g, " ").trim();

/** Checks a change reading: every change quotes the change order's own words and names a rule (or "" for a new one). */
export function validateChange(raw: unknown, orderText: string, mold: Mold, tools?: WorldToolInfo[]): { value?: ChangeExtraction; errors: string[] } {
  const directiveSchema = z.object({
    kind: z.literal("after_tool"),
    after_tool: z.string().min(1),
    call_tool: z.string().min(1),
    arguments: z.record(z.string(), z.string()),
  });
  const schema = z.object({
    summary: z.string(),
    changes: z.array(z.object({ rule_id: z.string(), new_text: z.string().min(1), cited_quote: z.string().min(1) })),
    directives: z.array(directiveSchema).optional().default([]),
  });
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  const value = parsed.data as ChangeExtraction;
  const errors: string[] = [];
  if (value.changes.length === 0) errors.push("changes is empty: the change order changes at least one rule");
  const orderWords = norm(orderText);
  for (const change of value.changes) {
    if (change.rule_id !== "" && !mold.rules.some((rule) => rule.id === change.rule_id)) errors.push(`change names rule ${change.rule_id}, which the mold does not have (ids: ${mold.rules.map((r) => r.id).join(", ")})`);
    if (!orderWords.includes(norm(change.cited_quote))) errors.push(`change to ${change.rule_id || "a new rule"} cites "${change.cited_quote}", which is not in the change order's words`);
  }
  for (const [index, directive] of (value.directives ?? []).entries()) {
    const label = `directive ${index + 1}`;
    if (tools && !tools.some((tool) => tool.name === directive.after_tool)) errors.push(`${label} after_tool ${directive.after_tool} is not one of the client's tools (${tools.map((t) => t.name).join(", ")})`);
    const callTool = tools?.find((tool) => tool.name === directive.call_tool);
    if (tools && !callTool) {
      errors.push(`${label} call_tool ${directive.call_tool} is not one of the client's tools`);
      continue;
    }
    if (callTool) {
      const schema = callTool.input_schema as { properties?: Record<string, unknown>; required?: string[] };
      const keys = Object.keys(directive.arguments);
      for (const required of schema.required ?? []) {
        if (!keys.includes(required)) errors.push(`${label} call_tool ${directive.call_tool} needs argument ${required}`);
      }
      for (const key of keys) {
        if (schema.properties && !(key in schema.properties)) errors.push(`${label} call_tool ${directive.call_tool} has no field ${key}`);
      }
    }
  }
  return errors.length > 0 ? { errors } : { value, errors: [] };
}

/** Applies a validated change reading: named rules are rewritten (source: change_request), "" appends a new rule. */
export function applyMoldChanges(order: { order_id: string; request_text: string }, previous: Mold, change: ChangeExtraction): Mold {
  const next: Mold = JSON.parse(JSON.stringify(previous)) as Mold;
  for (const item of change.changes) {
    const existing = item.rule_id ? next.rules.find((rule) => rule.id === item.rule_id) : undefined;
    if (existing) {
      existing.text = item.new_text;
      existing.source = { kind: "change_request", quote: item.cited_quote };
      existing.status = "stated";
      delete existing.default_reason;
    } else {
      const number = next.rules.reduce((max, rule) => Math.max(max, Number(/^R(\d+)$/.exec(rule.id)?.[1] ?? 0)), 0) + 1;
      next.rules.push({
        id: `R${number}`,
        text: item.new_text,
        source: { kind: "change_request", quote: item.cited_quote },
        status: "stated",
      });
    }
  }
  next.version = previous.version + 1;
  next.history = [...previous.history, { version: next.version, at: new Date().toISOString(), order_id: order.order_id, change: order.request_text }];
  return next;
}

export function renderMold(mold: Mold): string {
  const lines = [
    `# ${mold.product_id} for ${mold.client}, mold v${mold.version}`,
    "",
    mold.what_it_does,
    "",
    "## The request",
    "",
    `> ${mold.request}`,
    "",
    `## Rules (${mold.rules.length})`,
    "",
    ...mold.rules.flatMap((rule) => {
      const provenance =
        rule.source.kind === "person"
          ? `${rule.source.persona} answered *"${rule.source.question}"*`
          : rule.source.kind === "change_request"
            ? `the change order: *"${rule.source.quote}"*`
            : "nobody: a default";
      return [`- **${rule.id}**${rule.client_ref ? ` (client's ${rule.client_ref})` : ""} ${rule.text}`, `  - from: ${provenance}${rule.status === "default" ? " (default)" : ""}`];
    }),
    "",
    "## Facts",
    "",
    ...(mold.facts.length ? mold.facts.map((fact) => `- ${fact}`) : ["None."]),
    ...(mold.api_notes?.length ? ["", "## API observations (from policy pages and practice-copy tools)", "", ...mold.api_notes.map((note) => `- ${note}`)] : []),
    "",
    "## Style",
    "",
    `- Reply: ${mold.style.reply}${mold.style.sign_off ? ` Sign-off: "${mold.style.sign_off}".` : ""}`,
    ...(mold.channels.length ? [`- Channels: ${mold.channels.join(" ")}`] : []),
    ...(mold.success_measures.length ? ["", "## Success measures", "", ...mold.success_measures.map((item) => `- ${item}`)] : []),
    "",
    "## Defaults to confirm",
    "",
    ...(mold.defaults.length ? mold.defaults.map((item) => `- ${item.need} — default: ${item.default} (${item.reason})`) : ["None."]),
    "",
    "## History",
    "",
    ...(mold.history.length ? mold.history.map((item) => `- v${item.version} ${item.at} order ${item.order_id}: ${item.change}`) : ["- v1: mold from discovery"]),
  ];
  return `${lines.join("\n")}\n`;
}
