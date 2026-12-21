---
id: 2
title: "Pure claim, contact-window and allergen-swap rules"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: plan
created_at: 2026-12-19T14:36:57.678Z
closed_by_commit: 04a4e67d7c5458fdb6a6720ee0416d9a9016859e
closed_at: 2026-12-19T14:42:54.392Z
---

## What to build
Create `src/claims.ts` and `src/allergens.ts`, importing shared types from `src/domain.ts`. Both are pure. They decide amounts and eligibility only; they never call tools or move money.

`src/claims.ts` exports:
- `toClaimLine(raw: Record<string, unknown>): ClaimLine | undefined`. Read name aliases `item`/`name`, quantity `qty`/`quantity` default 1, and price with `moneyToMinor(price, "auto")` so `"12.50"` becomes 1250 and integer minor-unit values remain minor units. Ignore zero, negative, non-integer quantity or unparsable price by returning undefined.
- `withinContactWindow(deliveredDate:string, now:Date, tz:string): boolean`. Compare local calendar dates in `tz`: day 0 through day 7 after delivery are within the provisionally applied 7-day window; day 8 or later is outside.
- `planClaims(input: {missing:ClaimLine[]; spoiled:Array<{line:ClaimLine; photoProvided:boolean}>; deliveredDate:string; now:Date; tz:string; finalSale:boolean; giftCard:boolean}): ClaimPlan`.
  `ClaimPlan {refundMinor:number; creditMinor:number; remedies:Array<{type:"card-refund"|"store-credit"; line:string; amountMinor:number}>; askPhoto:boolean; handoff?: "outside-window"|"final-sale-or-gift-card"|"invalid-amount"}`.
  * A missing item produces a card refund of `priceMinor × qty`; no photo is required. It never produces store credit.
  * A spoiled item with a photo produces store credit of `priceMinor × qty`; it never produces a card refund even if the customer asked for a refund.
  * If any spoiled item lacks a photo, the entire ticket is held: `askPhoto: true`, `refundMinor: 0`, `creditMinor: 0`, and no remedy for any line, including missing lines. The held work resumes only when a real photo arrives.
  * If the order is final-sale or gift-card, or the contact window has passed, return zero money and the corresponding handoff; nothing is issued on an unconfirmed eligibility category. If a line has an invalid amount, hand off the claim with zero money.
  * Otherwise sum all missing refunds and all photo-backed spoiled credits across lines. The refund total is what the approval threshold compares; credits are handled by the credit rule.

`src/allergens.ts` exports:
- `normaliseAllergen(value:string): string` (trim, collapse spaces, lower-case; no stemming or substring matching).
- `assessSwap(declared:string[], targets:MealOption[]): SwapAssessment`, where `SwapAssessment` is `{outcome:"allowed"; meal:MealOption} | {outcome:"choose"; options:MealOption[]} | {outcome:"refuse"; reason:"allergen"|"unknown"}`.
  * `targets` are the meals the customer explicitly asked for, in the order stated, already resolved against known meal records by intake.
  * A target is unsafe when its `allergens` is a non-null list intersecting the declared set; it is unknown when `allergens` is null/absent and the declared set is non-empty. An empty target list `[]` is known-safe.
  * When no allergens are declared, the first target is allowed even if its allergen list is unknown, because it cannot contain a declared allergen.
  * If the first target is safe, return allowed for it. If the first target is unsafe or unknown but another explicitly offered target is known-safe, return `choose` with only the safe options and perform no swap. If every target is unsafe, return `refuse` with reason `allergen`. If there is no safe target and at least one is unknown, return `refuse` with reason `unknown`. Refusal means no `subscription_swap` call and a customer reply naming the allergen when one was found.

## Rules behind it
- **R6**: Missing items are refunded to the card the order was paid with at the meal's price.
  - from aoife answered "What is the approval limit for store credit, and who approves above it?"
- **R7**: Spoiled items get store credit for the meal only when the customer provides a photo, and without a photo the desk asks for one and moves no money.
  - from aoife answered "What is the approval limit for store credit, and who approves above it?"
- **R10**: Never swap a meal into one that contains an allergen the subscription declares, and if the only possible swap would contain one, refuse the swap and tell the customer.
  - from declan answered "What is the rule for a meal swap?"

## Behaviours this issue delivers
- A claim amount is unit price in minor units times quantity, so `"12.50"` with quantity 2 is 2500 and two lines of 1250 and 1500 total 2750; a missing or non-positive amount yields no money and a handoff.
- A missing item with no photo produces a card refund only; a photo-backed spoiled item produces store credit only and never a card refund.
- A spoiled item without a photo sets askPhoto and returns zero card refund and zero credit for the whole ticket, including any missing line on the same ticket.
- Contact on local calendar day 7 after delivery is within the 7-day window; day 8 is outside and hands off with zero money, as do final-sale and gift-card orders.
- Allergen matching is exact after trim/case normalisation and never substring matching: declared `nut` does not match a meal listing `coconut`, while `nuts` matches ` Nuts ` and refuses the swap.
- If the requested meal is unsafe but another explicitly offered meal is known-safe, the outcome is choose-safe with no swap; if every offered meal is unsafe the outcome is refusal for allergen, and if all are unknown it is refusal for unknown.

## Tests to carry
- **claim_amount_parses_major_price_and_multiplies_quantity**: given a line with price ``12.50`` and qty 2, and another with price 1500 and qty 1; when toClaimLine and planClaims are called for missing items; then the refund is 2500 for the first and 2500 plus 1500 equals 4000 in total
- **missing_item_is_card_refund_without_photo**: given a missing line priced 1800 with no photo on the ticket; when planClaims runs within the contact window; then refundMinor is 1800, creditMinor is 0, askPhoto is false and the remedy type is card-refund
- **spoiled_photo_is_credit_never_card_refund**: given a spoiled line priced 1800 and photoProvided true; when planClaims runs; then creditMinor is 1800, refundMinor is 0 and the only remedy is store-credit even if the message asks for a card refund
- **spoiled_without_photo_holds_the_whole_ticket**: given one missing line of 1000 and one spoiled line of 1500 whose photoProvided is false; when planClaims runs; then askPhoto is true and both refundMinor and creditMinor are 0
- **seven_day_contact_window_boundary**: given delivery on 2026-12-01 in Europe/Dublin; when the claim is checked at 23:59:59 local on 2026-12-08 and at 00:00:00 local on 2026-12-09; then the first is within the window and the second hands off as outside-window with zero money
- **final_sale_and_gift_card_hand_off**: given an otherwise valid missing line of 1800; when planClaims is called with finalSale true, and separately with giftCard true; then each returns zero refund and zero credit with handoff final-sale-or-gift-card
- **allergen_exact_match_refuses_swap**: given declared allergens [' Nuts '] and one target meal whose allergens are ['nuts']; when assessSwap runs; then the outcome is refuse with reason allergen
- **allergen_does_not_match_substrings_or_empty_list**: given declared ['nut']; targets ['coconut'] with allergens ['coconut'], and a target with allergens []; when assessSwap evaluates each target; then both are allowed because neither contains the declared allergen
- **unknown_target_allergens_are_not_assumed_safe**: given declared ['dairy'] and a target with allergens null; when assessSwap runs; then the outcome is refuse with reason unknown and no swap is allowed
- **multiple_swaps_choose_safe_or_refuse_when_all_unsafe**: given declared ['dairy'] and targets A(dairy), B(gluten) and separately targets A(dairy), B(dairy); when assessSwap runs; then the first returns choose with only B and no allowed meal; the second returns refuse for allergen
- **no_declared_allergens_allows_any_resolved_target**: given declared allergens [] and one target with allergens null; when assessSwap runs; then the target is allowed

## Files
- src/claims.ts
- src/allergens.ts
- test/claims.test.ts
- test/allergens.test.ts
