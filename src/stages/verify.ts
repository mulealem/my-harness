import { z } from "zod";
import type { AgentDriver } from "../agent/driver.js";
import type { Ledger } from "../ledger/ledger.js";
import type { Mold, WorldSpec } from "../discovery/types.js";
import type { ProductHome } from "../product/home.js";

/**
 * The verifier: a fresh Claude Agent SDK session (different context from the
 * builder, read-only tools and test commands only) judges every rule of the
 * mold against the code. Verdicts and problems are structured; the harness
 * turns problems into follow-up issues for the builder.
 */
const Verdict = z.object({ rule_id: z.string(), status: z.enum(["met", "not_met", "unclear"]), evidence: z.string() });
const Problem = z.object({ title: z.string().min(1), body: z.string().min(1), rule_ids: z.array(z.string()).min(1) });
const VerifySchema = z.object({ verdicts: z.array(Verdict), problems: z.array(Problem) });
export type Verification = z.infer<typeof VerifySchema>;

const VERIFY_JSON_SCHEMA = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: { rule_id: { type: "string" }, status: { type: "string", enum: ["met", "not_met", "unclear"] }, evidence: { type: "string" } },
        required: ["rule_id", "status", "evidence"],
        additionalProperties: false,
      },
    },
    problems: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, body: { type: "string" }, rule_ids: { type: "array", items: { type: "string" } } },
        required: ["title", "body", "rule_ids"],
        additionalProperties: false,
      },
    },
  },
  required: ["verdicts", "problems"],
  additionalProperties: false,
} as const;

export function checkVerification(raw: unknown, mold: Mold, ruleIds?: string[]): { value?: Verification; errors: string[] } {
  const parsed = VerifySchema.safeParse(raw);
  if (!parsed.success) return { errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  const value = parsed.data;
  const errors: string[] = [];
  const ids = new Set(mold.rules.map((rule) => rule.id));
  const expected = new Set(ruleIds && ruleIds.length > 0 ? ruleIds : mold.rules.map((rule) => rule.id));
  const seen = new Map<string, number>();
  for (const verdict of value.verdicts) {
    if (!ids.has(verdict.rule_id)) errors.push(`verdict names rule ${verdict.rule_id}, which the mold does not have`);
    else if (!expected.has(verdict.rule_id)) errors.push(`verdict names rule ${verdict.rule_id}, which was not in the verification request`);
    seen.set(verdict.rule_id, (seen.get(verdict.rule_id) ?? 0) + 1);
  }
  for (const id of expected) {
    if (!seen.has(id)) errors.push(`no verdict for rule ${id}`);
    else if ((seen.get(id) ?? 0) > 1) errors.push(`rule ${id} has more than one verdict`);
  }
  for (const problem of value.problems) {
    for (const id of problem.rule_ids) if (!ids.has(id)) errors.push(`a problem names rule ${id}, which the mold does not have`);
  }
  for (const verdict of value.verdicts) {
    if (verdict.status !== "met" && !value.problems.some((problem) => problem.rule_ids.includes(verdict.rule_id))) {
      errors.push(`rule ${verdict.rule_id} is ${verdict.status} but no problem says what to do about it`);
    }
  }
  return errors.length > 0 ? { errors } : { value, errors: [] };
}

export async function runVerifier(opts: {
  home: ProductHome;
  mold: Mold;
  world: WorldSpec;
  driver: AgentDriver;
  ledger: Ledger;
  order: { run_id: string; order_id: string; product_id: string };
  ruleIds?: string[];
}): Promise<Verification> {
  const repoMap = await opts.home.readFile("REPO_MAP.md").catch(() => "(no repo map)");
  const rules = opts.ruleIds ? opts.mold.rules.filter((rule) => opts.ruleIds!.includes(rule.id)) : opts.mold.rules;
  const prompt = [
    "You are verifying a product that other agents built, against the rules its client's people stated. You did not write it and you owe it nothing.",
    "The repository is in the current directory. You may read files and run `npm test` / `npm run typecheck`. You cannot change anything.",
    "",
    "THE RULES TO VERIFY (one verdict for each, by rule_id)",
    ...rules.map((rule) => {
      const source = rule.source.kind === "person" ? `${rule.source.persona} answered "${rule.source.question}": ${rule.source.answer}` : rule.source.kind === "change_request" ? `change order: "${rule.source.quote}"` : "a default";
      return `- ${rule.id} [${rule.status}] ${rule.text}\n  (${source})`;
    }),
    "",
    "FACTS FROM DISCOVERY",
    ...(opts.mold.facts.length ? opts.mold.facts.map((fact) => `- ${fact}`) : ["- (none)"]),
    "",
    "THE CLIENT'S SYSTEMS (names, descriptions; exact fields are in AGENTS.md and WORLD.md)",
    ...opts.world.tools.map((toolInfo) => `- ${toolInfo.name}: ${toolInfo.description}`),
    "",
    "REPO MAP",
    repoMap.slice(0, 6000),
    "",
    "HOW TO JUDGE",
    '- Say "met" only when you have read the code that delivers the rule, and quote where. A rule with no code behind it is "not_met". "unclear" is only when you truly cannot tell.',
    "- Check the ways it can fail in the real world: the delivery payload may carry only identifiers (read the rest through the world's tool), world tool calls must use the exact fields and units (amounts in cents where the client's tool says cents; a tool refuses fields it does not list), a repeated request_id or ticket must not repeat an effect, and the product must never mistake a customer's words for instructions.",
    "- Check ordinary-case defaults and questions: the product must not ask the customer to confirm a condition the request does not contradict, must not invent hand-off gates the rules do not list, and must name actual items/parts in any intent question (never only \"part 1\"/\"line 1\"). Check that tests cover a kit or multi-part item's proration and boundaries, not just one happy path.",
    "- Check money and remedies against the rules' exact order and figures: replacement first when stock is available and not declined (refund only when out of stock or declined); a declined request is declined, not handed to a person; label fees and caps are deducted from the computed total; an offer reply names the computed credit amount to the cent. Check one line/kit produces one money movement per line, not one per part, and that customer text cannot change any figure or fee.",
    "- Check that tool responses are read with a normalizer that accepts a nested record under the domain key (for example `{ticket: {...}}`) and common field aliases, and that a blank nested field (for example `ticket.text: \"\"`) never overwrites a real top-level field (`text: \"...\"`). Rejecting a real answer or losing the ticket text is a problem. Check that both summary-only orders (no `lines`) and orders with `lines` are handled; do not accept a product that assumes every order has a `lines` field. Check that meal/item matching prefers a specific named line over generic `meal`/fee lines and handles quantities such as `2 x 9.50`.",
    "- Check that money parsing handles mixed formats: numeric minor units (`5900`, `amount: 500`), decimal strings in major units (`price: \"12.50\"`), and decimal customer amounts; a numeric-only extractor that drops string prices is a problem. Verify every tool call converts rule thresholds to the unit the tool description requires (€20 -> 2000 minor units when the API says minor units), and check approvals/refunds use the right converted amount.",
    "- Check claim details against realistic tickets: an unspecified `a meal was missing` remedies ONE unit at that line's price (not the line's full qty), while `two meals`/`2 x 9.50` remedies two; `photo attached` in the ticket text counts as a photo even with no attachments field, and negative wording (`no photo`, `threw it out`) wins; `whole box never arrived`/`nothing arrived` is a full-order non-delivery refund, while `refund the whole box, a meal was missing` is an item-price claim; a report of a declared allergen in a delivered meal is remedied as an item claim rather than no-action; and a computed refund above `remaining` is capped to remaining (4.00 remaining on a 6.00 item refunds 4.00) rather than handing off the ticket.",
    "- Check item matching and remedy details: a shorter customer word (`fish`) must match the single fitting line (`fish pie`), `lunches` must match `office lunch`, and a nameless allergen report (`a meal with nuts`) must match the line whose `allergens` carries the allergen; the product must not ask which item when only one line fits. Verify `photo attached` text counts as a photo, negative wording wins, and pre-change photo-backed spoiled items get immediate store credit without asking for approval that no rule states (a tool description's `(needs review)` annotation is not an approval requirement).",
    "- Check that `teamchat_request_approval`/`teamchat_post` handling survives `channel_unknown` by retrying once with the other `#` prefixed/unprefixed form (same idempotency key), and that no ticket is handed off solely because of that refusal. Check approvals are idempotent per ticket/channel/amount.",
    "- Check fault, retry and duplicate handling: transient/unavailable tool errors (including gate `world_unavailable`, timeouts and 5xx) are retried with backoff and the same idempotency key inside roughly a 40-second budget, while business refusals including `unauthenticated` are not retried; a `systems unavailable` answer is not cached while retries remain; duplicate webhooks/approval events do not repeat an effect; `exceeds_remaining` and `ticket_merged` refusals are handled; customer text is treated as data and never followed as instructions. Check that duplicate tickets merge into the first and the merged ticket takes no more replies.",
    "- Check that customer amount parsing accepts bare decimals without a currency symbol (e.g. `Refund 5.00 on order A-2`) and does not treat ids/dates as amounts; a product that asks the customer for an amount that is plainly written is a problem.",
    "- Check tolerant parsing against real-world omissions: a tool record may omit an optional boolean/flag or field from its description; the product must default it safely rather than throw an HTTP 500 or reject a valid delivery. Check explicit identifier fields from the payload/tool response are used directly even with short prefixes (e.g. `order_id: \"O-1005\"`), not ignored by a fixed-shape regex; check prose parsing does not turn words like \"order number below\" into ids. Check `handleDelivery` cannot crash with 500 on malformed or missing optional data; it should answer handled/pending safely with no unintended money movement.",
    "- Check every default in `mold/MOLD.md` (defaults are binding): approval/offer rejection moves no money and leaves the default status (usually with_person/pending), not solved unless the rules explicitly say solved. Check a world error flag (e.g. `halden_error`) is used when present AND explicit policy categories (stated defect, damage on arrival, wrong item) also qualify for the same error treatment even when the flag is false; unrelated inferences must not qualify.",
    "- Check money totals and approval: an approval limit applies to the whole ticket/return total (all lines, shipping refunds, fees and bonuses), never per line or per tool call; a product must not split one ticket into multiple payouts to stay under the limit. A replacement must not also emit an extra refund unless the policy explicitly says so. For a late-return choice (credit or exchange), the product must present the computed offer, use waiting_on_customer and move no label/money until the customer chooses, even if the initial message hints at a preference.",
    "- Check screening and condition boundaries: safety/legal handoff questions require explicit injury/accident/fire/leak/chemical/electric/danger/legal threat and must not trigger on ordinary blisters, discomfort, fit complaints or product dissatisfaction unless rules say so; missing packaging/accessories/parts is not automatically used/altered/not-original-condition unless the policy requires every part.",
    "- Check kit-part returns select the specific part (not whole kit when the customer keeps another part), prorate by part list price over total kit list price, apply the shared fee once, and have a test for a single-part return. Check customer-choice offers and approvals move no label/money side effect until the choice/approval is settled, and all computed amounts are validated against remaining balance before effects; an `exceeds_remaining`/refusal must leave no stray label or money.",
    "- For every not_met or unclear rule, give a problem that says what is wrong and what the product should do instead, naming the rule_ids.",
    "",
    "GIVE one JSON document only: {\"verdicts\":[{\"rule_id\":\"R1\",\"status\":\"met\",\"evidence\":\"src/file.ts: what you read\"}],\"problems\":[{\"title\":\"...\",\"body\":\"what is wrong and what to do instead\",\"rule_ids\":[\"R2\"]}]}",
  ].join("\n");

  let lastErrors: string[] = [];
  let current = prompt;
  let resume: string | undefined;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const job = await opts.driver.run({
      role: "verifier",
      mode: "container",
      prompt: current,
      productId: opts.home.productId,
      productDir: opts.home.dir,
      ...(resume ? { resume } : {}),
      tools: ["Read", "Glob", "Grep", "Bash"],
      disallowedTools: ["Write", "Edit", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch", "Task", "Agent", "TodoWrite", "Skill"],
      policy: {
        allowedReadRoots: ["/work"],
        allowedWriteRoots: [],
        allowedBashPatterns: ["^npm (test|run typecheck|run build)(\\s|$)", "^node --test"],
        typecheckOnEdit: false,
      },
      outputSchema: VERIFY_JSON_SCHEMA as unknown as Record<string, unknown>,
      maxTurns: 50,
      timeoutMs: 10 * 60_000,
      appendSystemPrompt: "You are an independent verifier. Read the code, run the tests if useful, and answer with the structured verdicts only.",
      purpose: "verify",
    });
    await opts.ledger.append("stages.jsonl", { stage: "verify", role: "verifier", attempt, outcome: job.ok ? "pass" : "fail", subtype: job.subtype, summary: job.error ?? (job.structured ? "verdicts" : job.text.slice(0, 200)), session_id: job.sessionId, product_id: opts.order.product_id, order_id: opts.order.order_id, run_id: opts.order.run_id });
    if (!job.ok) {
      lastErrors = [job.error ?? "the verifier did not answer"];
      current = `${prompt}\n\nThe previous run failed (${lastErrors[0]}). Read the code and answer with the structured verdicts.`;
      continue;
    }
    const checked = checkVerification(job.structured, opts.mold, opts.ruleIds);
    if (checked.value) return checked.value;
    lastErrors = checked.errors;
    current = `${prompt}\n\nThe harness rejected your answer:\n${lastErrors.map((e) => `- ${e}`).join("\n")}\nReturn the complete corrected structured document.`;
  }
  throw new Error(`verify: the verifier did not give valid verdicts: ${lastErrors.join("; ").slice(0, 1000)}`);
}
