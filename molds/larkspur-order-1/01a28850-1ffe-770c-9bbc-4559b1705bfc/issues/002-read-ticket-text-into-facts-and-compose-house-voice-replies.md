---
id: 2
title: "Read ticket text into facts and compose house-voice replies"
status: closed
created_by: harness
run: 01a28850-1ffe-770c-9bbc-4559b1705bfc
order: larkspur-order-1
stage: plan
created_at: 2026-12-18T08:46:27.887Z
closed_by_commit: 04543d9a5f75c2fba171ade69b906180d48e4c7c
closed_at: 2026-12-18T08:49:28.821Z
---

## What to build
Create `src/ticket-reading.ts`, `src/reply.ts`, `test/ticket-reading.test.ts` and `test/reply.test.ts`. Import pure types from `./desk.js`; import `IntentReader` from `./intent.js` and `findMoneyMentions` from `./money.js`. Reading and reply writing are separate from any world effect.

`src/ticket-reading.ts` contract:

```ts
export type RequestKind = "skip"|"pause"|"cancel"|"meal_swap"|"address_change"|"missing_item"|"spoiled_item";
export interface TicketFacts {
  kind: RequestKind;
  hasPhoto: boolean;
  targetMeal?: string;
  address?: string;
  untilWeek?: string;
  weekHint?: "this_week"|"next_week"|string;
  amountMentionMinor?: number;
}
export type TicketReading =
  | { status: "read"; facts: TicketFacts }
  | { status: "unclear"; reason: "none"|"multiple"; kinds: RequestKind[] }
  | { status: "unreadable" };
export const INTENT_FIELDS: readonly IntentField[];
export async function readTicketFacts(input: { text: string; ticketId: string; knownMealNames: readonly string[] }, reader: IntentReader): Promise<TicketReading>;
```

`readTicketFacts` trims `text`; if it is empty it returns `unreadable` without calling the reader and never passes `undefined`. It calls `reader.read(trimmed, INTENT_FIELDS, { deliveryId: ticketId })`; on `undefined` it retries exactly once with the same text, fields and context, then returns `unreadable`. Questions must be concrete yes/no customer-outcome questions, one per kind, e.g. "Is the customer asking to skip one box for a week?", "...pause the subscription until a later week?", "...cancel the subscription?", "...change the delivery address?", "...swap a meal in the box for another meal?", "...complain that an item was missing from the order?", "...complain that an item arrived spoiled?". A photo question is asked with the spoiled-item context: "Does the customer's message say they have a photo of the spoiled item?". Exactly one true kind returns `read`; zero returns `unclear` with reason `none`; two or more returns `unclear` with reason `multiple` and the true kinds sorted in `RequestKind` order. Never choose between kinds by guessing or by order.

Deterministic extraction fills optional facts and never invents data: `amountMentionMinor` is the first positive mention from `findMoneyMentions(trimmed)` and is informational only (it must never price a missing/spoiled remedy); `targetMeal` is filled only from an explicit swap cue ("swap X for/to Y", "instead of X ... Y") when exactly one candidate matches case-insensitively a name in `knownMealNames`, otherwise omitted; `address` is filled only from an explicit cue ("new address:", "change address to", "deliver to") followed by the rest of the line/paragraph, trimmed, or omitted if absent/ambiguous; `untilWeek` is the token after "until" matching ISO date `YYYY-MM-DD` or ISO week `YYYY-Www`, otherwise omitted; `weekHint` is `this_week` or `next_week` from those phrases when present. `hasPhoto` is `true` only when the reader answers the photo question true for a spoiled item; it is false for all other kinds and for a spoiled item with no photo.

`src/reply.ts` contract:

```ts
export type ReplyOutcome =
  | { kind: "applied"; what: "skip"|"pause"|"cancel"|"swap"|"address" }
  | { kind: "deferred_after_cutoff"; what: "skip"|"pause"|"cancel"|"swap"|"address"; effectiveDate: string }
  | { kind: "swap_refused_allergen"; mealName: string; allergens: readonly string[] }
  | { kind: "missing_refunded"; mealName: string; amountMinor: number }
  | { kind: "spoiled_credit"; mealName: string; amountMinor: number }
  | { kind: "spoiled_photo_needed"; mealName: string }
  | { kind: "awaiting_approval" }
  | { kind: "approval_rejected" }
  | { kind: "need_identifier" }
  | { kind: "need_detail"; detail: "address"|"week"|"meal" };
export const SIGN_OFF = "The Larkspur Pantry team";
export function formatMinor(amountMinor: number): string; // en-IE EUR, e.g. 1299 -> "€12.99"
export function composeReply(outcome: ReplyOutcome): string;
export function withSignOff(body: string): string;
```

Every `composeReply` result is a short, warm, single-problem message, at most 2000 characters, ending with a blank line and exactly `The Larkspur Pantry team`. Templates state the concrete outcome (meal name, formatted amount, effective date, allergen refusal, photo request, approval status, missing reference) without echoing the full customer message or any address. `withSignOff` appends the exact sign-off once and never duplicates it; if body plus sign-off would exceed 2000, caller-supplied dynamic values are truncated first. Amounts are formatted only in replies; all decisions stay in minor units.

## Rules behind it
- **R1** (client's cutoffs): Tuesday boxes close at Sunday 18:00 Irish time, Thursday boxes close Tuesday 18:00 Irish time, and Saturday boxes close Thursday 18:00 Irish time, and a change made after the cutoff applies to the following week.
  - from declan answered "What are the kitchen packing cutoffs for each delivery day and the kitchen time zone?"
- **R3** (client's missing-items): A missing item is refunded to the card at the meal's price.
  - from aoife answered "What is the approval limit for refunds and store credit, and who approves above it?"
- **R4** (client's spoiled-items): A spoiled item gets store credit for the meal only with a photo, and without a photo the desk asks for one and moves no money.
  - from aoife answered "What is the approval limit for refunds and store credit, and who approves above it?"
- **R5** (client's meal-swap-allergens): A meal must never be swapped into one containing an allergen the subscription declares, and if the only possible swap would, the swap is refused and the customer is told.
  - from declan answered "For meal swaps, what allergens must be respected and what does the kitchen need to know?"
- **R9** (client's reply-style): Replies to customers are short and warm and signed 'The Larkspur Pantry team'.
  - from roisin answered "Reply: how should our replies to customers be written and signed?"

## Behaviours this issue delivers
- Ticket text is read with explicit yes/no questions into exactly one of seven request kinds; zero or multiple true kinds returns unclear and never a guessed kind.
- An undefined reader result is retried once with the same non-empty text and concrete questions; a second undefined yields unreadable, and an empty message never calls the reader.
- Missing and spoiled complaints are distinguished; a spoiled complaint carries hasPhoto true only when the message says there is a photo, while a missing complaint never does.
- Bare decimal money mentions such as 5.00 are recorded via findMoneyMentions as evidence only and never replace the recorded meal price as the compensation amount.
- Swap target, address, and pause-until week are extracted only from explicit cues and known meal names/valid week tokens; absent or ambiguous values stay undefined so the flow asks rather than guesses.
- Every customer reply is short, addresses the outcome directly, formats minor units as euro, and ends with the exact sign-off 'The Larkspur Pantry team', including refusal, photo-request and approval outcomes.

## Tests to carry
- **skip_read_with_concrete_questions**: given text 'Please skip my box next week' and a reader that answers only skip true; when readTicketFacts runs; then status is read with kind skip and weekHint next_week, and every question passed to the reader names a customer request rather than an internal field
- **unreadable_retries_exactly_once**: given non-empty ticket text and a reader returning undefined twice; when readTicketFacts runs; then the reader is called twice with identical text and questions and the result is unreadable
- **empty_text_never_calls_reader**: given text '   ' and a spy reader; when readTicketFacts runs; then the reader is not called and the result is unreadable
- **multiple_request_kinds_are_unclear**: given a reader answering both cancel and address_change true; when readTicketFacts runs; then the result is unclear with reason multiple and kinds ['cancel','address_change'], with no facts returned
- **missing_versus_spoiled_photo**: given text 'My soup was missing' and text 'The soup arrived spoiled, photo attached'; when readTicketFacts runs with the corresponding reader answers; then the first is missing_item with hasPhoto false; the second is spoiled_item with hasPhoto true
- **bare_decimal_is_evidence_not_price**: given text 'I want 5.00 back for the missing meal' and known meal name 'Soup'; when readTicketFacts runs; then amountMentionMinor is 500 and the facts contain no compensation price field
- **address_and_swap_extraction_requires_explicit_cue**: given text 'Please change address to 4 Harbour Road, Cork' and text 'Swap the curry for the known meal Soup'; when readTicketFacts runs with knownMealNames ['Soup','Curry']; then address is '4 Harbour Road, Cork' and targetMeal is 'Soup'; a vague 'send something else' leaves targetMeal undefined
- **reply_formats_amount_and_signs_off**: given a missing_refunded outcome for Chilli with amountMinor 1299; when composeReply runs; then the reply mentions Chilli and €12.99, is at most 2000 characters, and ends with 'The Larkspur Pantry team'
- **allergen_refusal_and_photo_request_replies**: given a swap_refused_allergen outcome with milk and a spoiled_photo_needed outcome with Soup; when composeReply runs for each; then the refusal states the swap cannot be offered and names milk; the photo reply asks for a photo and mentions no money; both carry the exact sign-off

## Files
- src/ticket-reading.ts
- src/reply.ts
- test/ticket-reading.test.ts
- test/reply.test.ts
