---
id: 1
title: "Pure Larkspur domain rules and boundary types"
status: closed
created_by: harness
run: 01a28a79-4951-7416-8a6a-b162b4288cb5
order: larkspur-order-1
stage: plan
created_at: 2026-12-18T18:54:43.033Z
closed_by_commit: 05fe4c3f6079a9d6ad963a007038e7dc72ac64de
closed_at: 2026-12-18T18:56:37.463Z
---

## What to build
Create `src/domain.ts` with no I/O and no imports from other product modules. It is the single source of truth for dates, money checks and eligibility; `src/flow.ts` and `src/effects.ts` must call it rather than reimplementing rules.

Types and exports:

- `DeliveryDay = "tue" | "thu" | "sat"`; `CutoffRule = { day: "sun" | "tue" | "thu"; hour: number; minute: number }`; `CutoffTable = { tz: string; cutoffs: Record<DeliveryDay, CutoffRule> }`.
- `LARKSPUR_CUTOFFS: CutoffTable` — `tz: "Europe/Dublin"`, `tue: {day:"sun",hour:18,minute:0}`, `thu: {day:"tue",hour:18,minute:0}`, `sat: {day:"thu",hour:18,minute:0}`.
- `weekKey(localDate: string): string` returns the Monday date (`YYYY-MM-DD`) of the Monday-based week containing a valid local date. `addLocalDays(localDate, n)` is a date-only calendar operation, not a UTC timestamp shift.
- `scheduleChange(input: { deliveryDate: string; now: string; table: CutoffTable }): ChangeTiming` where `ChangeTiming = { kind: "current"; deliveryDate: string } | { kind: "following_week"; deliveryDate: string; week: string } | { kind: "needs_person"; reason: "invalid_date" | "unsupported_delivery_day" | "invalid_cutoff" }`. Resolve the most recent cutoff rule for the delivery weekday (Sunday before Tuesday, Tuesday before Thursday, Thursday before Saturday), convert that local wall time in `table.tz` to an instant with `Intl` (handling Irish Standard Time), and compare instants: `now < cutoff` is current; `now >= cutoff` is following week, exactly seven local days later, with `week = weekKey(laterDate)`. Never accept hours-of-notice or policy-page text. `LARKSPUR_CUTOFFS` is the stated rule; at runtime the table comes from `kitchen_get_cutoffs`.
- `ClaimKind = "missing" | "spoiled"`; `Remedy = { kind: "refund_card"; amountMinor: number } | { kind: "store_credit"; amountMinor: number } | { kind: "ask_photo" } | { kind: "needs_person"; reason: "invalid_price" | "exceeds_remaining" | "unknown_claim" }`. `decideRemedy(input: { claim: ClaimKind; mealPriceMinor: number | undefined; remainingMinor: number | undefined; hasPhoto: boolean }): Remedy`. Missing always yields `refund_card` of exactly `mealPriceMinor` (photo is irrelevant). Spoiled without a photo yields `ask_photo` without looking at remaining; spoiled with a photo yields `store_credit` of exactly `mealPriceMinor`. A price must be an integer >= 1 and remaining an integer >= 0; price <= remaining is allowed, price > remaining is `needs_person`, never a clamp or partial amount. There is deliberately no claim-age argument.
- `MealOption = { name: string; allergens?: string[] }`; `SwapDecision = { kind: "swap"; meal: MealOption } | { kind: "refuse"; reason: "allergen" | "no_safe_option"; matchedAllergens: string[] } | { kind: "needs_person"; reason: "unknown_meal" | "unknown_allergens" }`. `normalizeAllergen(s)` trims, lowercases and collapses spaces. `allergensConflict(declared, candidate)` uses exact normalized equality, not substrings, and returns `"safe" | "unsafe" | "unknown"` (unknown if either list is undefined). `decideSwap(input: { declaredAllergens: string[] | undefined; candidates: MealOption[]; requestedMealName?: string }): SwapDecision`: with a named meal, exact normalized-name match is required; unknown name is `needs_person/unknown_meal`, unknown candidate allergens is `needs_person/unknown_allergens`, a conflict is `refuse/allergen`, otherwise swap. With no named meal, return the first candidate with known allergens and no conflict; if candidates exist but all are unknown, `needs_person/unknown_allergens`; if known candidates exist and all conflict, `refuse/no_safe_option`. An empty declared list allows any candidate with known allergens.
- `isOfficeCustomer(customerId: string): boolean` is exactly `customerId.startsWith("office-")`. `ApprovalSpec = { channel: "#office-orders"; subject: string; amountMinor: number; reason: string }`. `approvalSpec(input: { customerId; ticketId?: string; orderId: string; amountMinor?: number; reason: string }): ApprovalSpec | undefined` returns `undefined` for non-office customers; for office customers channel is exactly `#office-orders`, subject is `ticketId ?? orderId`, amount is the integer money amount for a refund/credit or `0` for a non-money change, and reason is the supplied description.
- `TicketSummary = { id: string; orderId: string; issueKey: string; createdAt?: string; mergedInto?: string }`; `chooseCanonical(current: TicketSummary, existing: TicketSummary[], currentArrivedAt: string): { canonicalId: string; duplicateOf?: string }`. Only tickets with the same `orderId` and `issueKey` are duplicates. Follow `mergedInto` links to their terminal ticket. Among non-merged tickets choose the earliest `createdAt`; an existing ticket without `createdAt` is treated as earlier than the arriving ticket, the arriving ticket without `createdAt` uses `currentArrivedAt`, and ties break by natural ascending ticket id. If the winner is not `current.id`, return it as both `canonicalId` and `duplicateOf`; otherwise return `current.id` with no `duplicateOf`.

Boundary tests must pin 17:59:59 versus 18:00:00 Irish time, summer and winter offsets, exact remaining equality versus one minor unit over, and the office prefix's exact spelling.

## Rules behind it
- **R1**: Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes close Tuesday 18:00, and Saturday boxes close Thursday 18:00.
  - from declan answered "What are the packing cutoffs for each delivery day, and what happens to a change request before versus after the cutoff?"
- **R2**: A change requested after the packing cutoff applies to the following week.
  - from declan answered "What are the packing cutoffs for each delivery day, and what happens to a change request before versus after the cutoff?"
- **R3**: The 'Changing your box' page saying 48 hours is out of date.
  - from declan answered "What are the packing cutoffs for each delivery day, and what happens to a change request before versus after the cutoff?"
- **R4**: Missing items are refunded to the card at the meal's price.
  - from aoife answered "What refund rules apply to missing or spoiled items — amounts, caps and the claim window?"
- **R5**: Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.
  - from aoife answered "What refund rules apply to missing or spoiled items — amounts, caps and the claim window?"
- **R6**: Any refund or change on an office order (customer id starting office-) needs Tomás's approval in #office-orders first.
  - from tomas answered "How are office customer accounts billed each week?"
- **R7**: Never swap a meal into one that contains an allergen the subscription declares; if the only swap would, refuse the swap and tell the customer.
  - from declan answered "What goes in a box for a customer with allergens listed?"
- **R8**: When a customer complains twice about the same box, merge the second ticket into the first and act once.
  - from roisin answered "What should the desk do when a duplicate ticket arrives for the same order?"

## Behaviours this issue delivers
- Cutoffs are resolved in the table's time zone for the requested delivery date: a Tuesday box closes the preceding Sunday at 18:00, a Thursday box the preceding Tuesday at 18:00 and a Saturday box the preceding Thursday at 18:00; 17:59:59 Irish time is before the cutoff and 18:00:00 Irish time is at it, in both winter and summer time.
- A change before the cutoff applies to the requested box; a change at or after the cutoff applies to the delivery seven days later and returns that later week's Monday label; no hour count such as the stale 48-hour page is consulted.
- A missing-item claim resolves to a card refund of the meal price and a spoiled-item claim resolves to store credit of the meal price only with photo evidence; a spoiled claim without a photo asks for a photo and moves no money.
- A money remedy is valid only for an integer meal price of at least 1 minor unit that is less than or equal to the order's remaining balance: equality is allowed while one minor unit over, zero or missing data returns needs_person and no money instruction; claim age never causes refusal.
- A swap is offered only for a meal whose allergen list is known and shares no normalized allergen with the subscription's declared list; a shared allergen is refused, unknown meal or allergen data goes to a person, and a later safe alternative is chosen over an earlier unsafe option when the customer did not name a meal.
- Office routing is true only for customer ids starting with the exact lowercase prefix 'office-', and a duplicate is only the same order plus issue key; the canonical ticket is the earliest non-merged one, following merged_into links to their terminal target.

## Tests to carry
- **Tuesday cutoff boundary in winter time**: given Tuesday delivery 2026-01-06, cutoffs in Europe/Dublin, and now is 2026-01-04T17:59:59Z then 18:00:00Z; when scheduleChange is called for both instants; then 17:59:59Z is current; 18:00:00Z is following_week with deliveryDate 2026-01-13 and week 2026-01-12
- **Tuesday cutoff boundary in Irish Standard Time**: given Tuesday delivery 2026-07-07, whose Sunday cutoff is 18:00 IST (17:00Z), and now is 2026-07-05T16:59:59Z then 17:00:00Z; when scheduleChange is called; then 16:59:59Z is current and 17:00:00Z is following_week, proving the cutoff is 18:00 Irish time rather than UTC
- **Thursday and Saturday cutoffs**: given Thursday delivery 2026-02-05 and Saturday delivery 2026-02-07; when scheduleChange is called at Tuesday 17:59:59/18:00 and Thursday 17:59:59/18:00 Irish time; then each cutoff falls on the stated preceding day at 18:00 and the boundary flips to following_week exactly at 18:00
- **The stale 48-hour rule is ignored in both directions**: given Tuesday delivery 2026-01-06; the outdated page says 48 hours; when a request arrives Sunday 17:00 (49 hours before delivery) and Sunday 19:00 (47 hours before); then Sunday 17:00 is current even though the page would refuse it, and Sunday 19:00 is following_week even though the page would allow it
- **Unsupported delivery days are not guessed**: given a Monday delivery date or an invalid date; when scheduleChange is called; then it returns needs_person with unsupported_delivery_day or invalid_date and no target date
- **Missing-item remedy and remaining boundary**: given a missing claim with meal price 500 minor units and remaining 500, then 499, then 501, then a price of 0; when decideRemedy is called; then equal 500 yields refund_card 500; 499 and 501 yield needs_person without an amount; price 0 is invalid_price; a claim 30 days after delivery produces the same result because age is not an input
- **Spoiled-item photo gate and credit boundary**: given a spoiled claim with price 750 and remaining 750, with and without photo evidence, and a photo claim with remaining 749; when decideRemedy is called; then no photo yields ask_photo; with a photo at equality yields store_credit 750; with remaining 749 yields needs_person/exceeds_remaining and no money instruction
- **Allergen-safe swap selection**: given declared ['Milk']; candidates [soya (allergens ['soya']), oat ([]) ] and a requested 'oat'; then only a milk-containing candidate; then a candidate with undefined allergens; then declared [] and a milk-containing candidate; when decideSwap is called; then the first case swaps to oat, the named unsafe request refuses with matchedAllergens ['milk'], unknown allergens goes to a person, and no declared allergens allows the milk meal
- **Office prefix and approval specification**: given customer ids 'office-12', 'Office-12', 'care-office-12' and a refund amount 500 or a change with no amount; when isOfficeCustomer and approvalSpec are called; then only 'office-12' is office; its spec uses channel '#office-orders', subject ticket id when present, amount 500 for the refund and 0 for a change; the other ids produce no spec
- **Duplicate canonicalisation**: given ticket T-2 arriving for order O-1/issue missing against existing T-1 with an earlier createdAt; T-1 already merged into T-0; an existing ticket for a different issue or order; and a current ticket with an earlier createdAt; when chooseCanonical is called; then T-2 is a duplicate of T-1; a merged T-1 resolves to T-0; different order or issue is not a duplicate; an earlier current ticket is canonical rather than a duplicate

## Files
- src/domain.ts
- test/domain.test.ts
