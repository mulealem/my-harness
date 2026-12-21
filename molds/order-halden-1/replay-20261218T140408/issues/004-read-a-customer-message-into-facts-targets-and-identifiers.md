---
id: 4
title: "Read a customer message into facts, targets and identifiers"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: plan
created_at: 2026-12-18T14:08:49.430Z
closed_by_commit: 7bbfdd00ce4c2e6e94f6cc7f78992f173dc8e263
closed_at: 2026-12-18T14:18:32.000Z
---

## What to build
Create `src/facts.ts`. Export `SafetyFacts {injuryOrSafety; legalThreat; unreadable}`, `readSafety(text, intent, context)` and `readRequest(text, order, intent, context, options?: {pendingOffer?: boolean})` returning `RequestFacts {wantsReturnRemedy; defect; damagedOnArrival; wrongItem; usedOrWorn; declinedReplacement; choice: 'credit'|'exchange'|null; exchangeItemId?; targets: TargetRef[]; unreadable}`. `intent` is `Pick<IntentReader,'read'>` so tests can stub it. The caller must already have read the ticket with `helpdesk_get_ticket` and pass a non-empty body (fall back to subject); never pass undefined as text. Safety/legal screening asks explicitly about injury, accident, fire, leak, electric/chemical hazard, danger, a lawsuit or legal threat, and states that ordinary discomfort, blisters, fit complaints, mild skin irritation or dissatisfaction are not safety incidents; only explicit reports make these true. The request reader asks in concrete customer-outcome terms covering return, refund, exchange, replacement and repair; asks whether the customer says the item is defective, arrived damaged, is the wrong item, or was used/worn/washed/altered (ordinary condition is the default, so there is no question confirming unused); asks if a replacement is declined; and only when `pendingOffer` is true asks whether the customer chooses store credit or an exchange. For each order line and each kit part, build a question naming the actual item/part name and its id (never 'line 1' or 'part 1'); truncate names if needed to stay within 300 characters. Batch questions into calls of at most 16, retry an undefined answer once, and return `unreadable: true` with no guessed booleans if it is still undefined. Target selection prefers a named kit part over the whole kit and never includes a part the customer says they are keeping; a single-line order defaults to that line when no line is named, while multi-line orders use the selected lines or parts. `exchangeItemId` is only set when the message states a SKU/id that matches an item in the order; never invent one. Export `parseOrderReference(text)` for fallback prose parsing: accept any non-empty identifier token containing a digit (for example A-2 or O-1005), ignore stop words such as 'number', 'below', 'right' and 'with', extract a full email address, and never override an explicit `order_id` or `customer_email` from the payload or ticket.

## Rules behind it
- **R1** (client's R1): Rule R1: unused items in original condition returned within 30 days of delivery get a full refund to the original payment method, with the day of delivery counted as day 0 so day 30 is inside the window and day 31 is outside.
  - from ivy answered "What is the return window — how many days from delivery can a customer return an item, and is the last day included?"
- **R3** (client's R2): Rule R2: unused items returned on day 31 through day 60 get store credit or an exchange, not a refund.
  - from ivy answered "What does the policy say about returns that arrive after the 30-day window — late returns?"
- **R5** (client's R3): Rule R3: an item defective in normal use is covered for 1 year from delivery, whether worn or not.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R6** (client's R3): Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R12** (client's R9): Rule R9: a return needs an order number or an email that matches the order, and without either the software asks the customer and takes no other action.
  - from ivy answered "What should the software do when a request is missing an order number or customer identifier?"
- **R15** (client's R11): Rule R11: an injury or safety incident, a legal threat, an open payment dispute, or more than 3 returns by the same customer in the last 90 days is handed to a person and the software makes no decision at all.
  - from ivy answered "What are all the numbered rules (R1 through R11) in the returns policy, and what topic does each cover?"

## Behaviours this issue delivers
- An explicit ticket/payload order_id or customer_email is authoritative; prose parsing is used only when both are absent, accepts short ids such as A-2 and O-1005, ignores 'order number below', and extracts an exact email.
- Safety/legal facts are true only for explicit injury, accident, fire, leak, electric/chemical hazard, danger, lawsuit or legal threat; ordinary discomfort, blisters, fit, mild irritation and dissatisfaction are false.
- Request facts cover return, refund, exchange, replacement and repair; defect, damage, wrong item and used/worn are false unless the customer's words state them, and no question merely confirms the ordinary unused case.
- Target selection asks about the actual item and kit part names/ids, prefers a specifically named returned part over the whole kit, and excludes a part the customer says they are keeping.
- When a late offer is pending, the reader captures credit versus exchange choice; declined replacement and a matching exchange SKU are captured only when stated, and an unstated choice stays null.
- Each read question set is at most 16 questions, retries once on undefined, and then returns unreadable with no effects or guessed values.

## Tests to carry
- **explicit_identifier_wins_and_prose_fallback_parses**: given A ticket with explicit order_id O-9 and prose 'order A-2', then one with no explicit id and 'order number below', then 'O-1005' and 'me@example.com'; when resolveReference/parseOrderReference run; then O-9 wins over prose; 'below' yields no id; A-2, O-1005 and the exact email are extracted
- **safety_and_legal_boundaries**: given Messages about blisters/fit/mild irritation/dissatisfaction and messages reporting a fire, leak, accident or lawsuit; when readSafety runs with a stub reader that follows the boundary wording; then the first group is false/false and the explicit hazard or legal-threat group is true; the questions contain the inclusion and exclusion terms
- **request_facts_default_to_ordinary**: given A message that asks to swap an item with no mention of wear, defect or damage, and another that says the item is defective; when readRequest runs; then both have wantsReturnRemedy true; the first has defect/damage/wrong/used false; the second has defect true; no question asks the customer to confirm unused
- **kit_part_target_beats_whole_kit**: given A pot-and-pan kit and the message 'returning the Pot (part pot-1), keeping the Pan'; when readRequest and target selection run; then the target is only the Pot part, the question names Pot and pot-1, and the whole-kit flag does not widen it
- **choice_decline_and_exchange_sku_only_when_stated**: given A pending offer with no choice, a message choosing credit, a message declining replacement, and one naming SKU PAN-1; when readRequest runs; then the choice is null unless credit/exchange is stated and pendingOffer is true; decline is true only when stated; exchangeItemId is PAN-1 only when it matches an order item
- **undefined_read_retries_once_then_unreadable**: given A stub that returns undefined once then valid flags, and another that always returns undefined; when readRequest runs; then the first succeeds after the retry; the second returns unreadable true with no guessed facts; each call has 1..16 questions

## Files
- src/facts.ts
- test/facts.test.ts
