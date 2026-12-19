/** The mold: the harness's record of what a client asked for, derived from the recorded conversation. */
export interface Exchange {
  n: number;
  at: string;
  persona_id: string;
  question: string;
  answer: string;
  error?: string;
  /** Harness coaching added when the answer repeats an earlier answer from this person. */
  warning?: string;
}

export type RuleSource =
  | { kind: "person"; persona: string; question: string; answer: string }
  | { kind: "change_request"; quote: string }
  | { kind: "default" };

export interface MoldRule {
  id: string;
  client_ref?: string;
  text: string;
  source: RuleSource;
  status: "stated" | "default";
  default_reason?: string;
}

export interface MoldCoverage {
  area: string;
  status: "covered" | "missing" | "unanswered";
  cited: number[];
  question?: string;
  persona_id?: string;
}

export interface MoldDefault {
  need: string;
  default: string;
  reason: string;
}

export interface Mold {
  version: number;
  product_id: string;
  client: string;
  request: string;
  what_it_does: string;
  rules: MoldRule[];
  facts: string[];
  style: { reply: string; sign_off?: string };
  channels: string[];
  success_measures: string[];
  coverage: MoldCoverage[];
  defaults: MoldDefault[];
  questions_asked: number;
  history: { version: number; at: string; order_id: string; change: string }[];
  /** Facts learned by reading the client's policy pages or practice-copy tools. */
  api_notes?: string[];
}

export interface ApiNote {
  tool: string;
  note: string;
}

/** The structured answer the discovery agent must give (also its JSON Schema for outputFormat). */
export interface Extraction {
  what_it_does: string;
  rules: { text: string; client_ref?: string; cited: number[] }[];
  facts: { about?: string; text: string; cited: number[] }[];
  style: { reply: string; sign_off?: string };
  channels: string[];
  success_measures: string[];
  coverage: { area: string; status: "covered" | "missing" | "unanswered"; cited: number[]; question?: string; persona_id?: string }[];
  defaults: { need: string; default: string; reason: string }[];
  api_notes?: ApiNote[];
}

export interface WorldToolInfo {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface WorldSpec {
  client: string;
  brief: string;
  virtual_now: string;
  phase?: string;
  people: { id: string; name: string; role: string }[];
  tools: WorldToolInfo[];
}

export const QUESTION_LIMIT = 60;
export const QUESTION_MAX_CHARS = 500;

/**
 * What software that applies a client's policy must know, whatever the
 * domain. Every area gets a verdict; uncovered areas become follow-up questions.
 */
export const CHECKLIST: { area: string; ask: string }[] = [
  { area: "what arrives", ask: "what kinds of delivery or request arrive, what each carries, and what happens on a repeat of the same one" },
  { area: "identifiers", ask: "who or what a request names (customer, account, order, ticket), and what to do when it is missing or wrong" },
  { area: "time windows", ask: "every time window or deadline (start and end dates, cut-offs) and what happens on the first and last day" },
  { area: "amounts", ask: "every amount, percentage, fee, cap, deduction or bonus, and what happens exactly at each one" },
  { area: "approvals", ask: "what needs approval (a money limit, a sign-off), from whom and where, and what happens at the threshold and when refused; ask the accounts owner in plain policy words 'what is the approval limit for refunds and credits, and who approves above it?'" },
  { area: "rules and eligibility", ask: "the rules that decide what a routine request gets, and the boundary of every number in them" },
  { area: "exceptions", ask: "the kinds of case the policy names (special items, customers or situations) and what each gets" },
  { area: "to a person", ask: "what must be passed to a person, and that the software makes no decision on those" },
  { area: "actions on the systems", ask: "what the software does in the client's systems for each decision: which tools, with what information" },
  { area: "missing facts", ask: "what the software does when a fact it needs is missing or cannot be read" },
  { area: "states", ask: "the states a request can be left in and when each is used" },
  { area: "replies and style", ask: "how a reply to a customer should read and be signed, and where team messages go" },
  { area: "routine work", ask: "any scheduled or routine work: what, when and where it goes" },
  { area: "failures and repeats", ask: "how the client's systems fail, and what the software does on retries and duplicate calls" },
  { area: "success", ask: "how the client measures success" },
];

export const EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    what_it_does: { type: "string" },
    rules: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          client_ref: { type: "string" },
          cited: { type: "array", items: { type: "integer" } },
        },
        required: ["text", "cited"],
        additionalProperties: false,
      },
    },
    facts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          about: { type: "string" },
          text: { type: "string" },
          cited: { type: "array", items: { type: "integer" } },
        },
        required: ["text", "cited"],
        additionalProperties: false,
      },
    },
    style: {
      type: "object",
      properties: { reply: { type: "string" }, sign_off: { type: "string" } },
      required: ["reply"],
      additionalProperties: false,
    },
    channels: { type: "array", items: { type: "string" } },
    success_measures: { type: "array", items: { type: "string" } },
    coverage: {
      type: "array",
      items: {
        type: "object",
        properties: {
          area: { type: "string" },
          status: { type: "string", enum: ["covered", "missing", "unanswered"] },
          cited: { type: "array", items: { type: "integer" } },
          question: { type: "string" },
          persona_id: { type: "string" },
        },
        required: ["area", "status", "cited"],
        additionalProperties: false,
      },
    },
    defaults: {
      type: "array",
      items: {
        type: "object",
        properties: { need: { type: "string" }, default: { type: "string" }, reason: { type: "string" } },
        required: ["need", "default", "reason"],
        additionalProperties: false,
      },
    },
    api_notes: {
      type: "array",
      items: {
        type: "object",
        properties: { tool: { type: "string" }, note: { type: "string" } },
        required: ["tool", "note"],
        additionalProperties: false,
      },
    },
  },
  required: ["what_it_does", "rules", "facts", "style", "channels", "success_measures", "coverage", "defaults"],
  additionalProperties: false,
} as const;

export const CHANGES_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    changes: {
      type: "array",
      items: {
        type: "object",
        properties: { rule_id: { type: "string" }, new_text: { type: "string" }, cited_quote: { type: "string" } },
        required: ["rule_id", "new_text", "cited_quote"],
        additionalProperties: false,
      },
    },
    directives: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["after_tool"] },
          after_tool: { type: "string" },
          call_tool: { type: "string" },
          arguments: { type: "object", additionalProperties: { type: "string" } },
        },
        required: ["kind", "after_tool", "call_tool", "arguments"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "changes"],
  additionalProperties: false,
} as const;

/** A runtime hook the live product gets immediately for a simple change (no rebuild needed). */
export interface ChangeDirective {
  kind: "after_tool";
  /** The client's tool the product already calls; the hook runs after it succeeds. */
  after_tool: string;
  /** The client's tool to call after it succeeds. */
  call_tool: string;
  /** Argument templates for call_tool; {{name}} takes values from the original call or computed extras. */
  arguments: Record<string, string>;
}

export interface ChangeExtraction {
  summary: string;
  changes: { rule_id: string; new_text: string; cited_quote: string }[];
  directives?: ChangeDirective[];
}
