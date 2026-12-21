---
id: 1
title: "Pure desk rules: cutoffs, remedies, approvals and duplicate resolution"
status: closed
created_by: harness
run: 01a28850-1ffe-770c-9bbc-4559b1705bfc
order: larkspur-order-1
stage: plan
created_at: 2026-12-18T08:46:27.866Z
closed_by_commit: 01463ffb4c6fde94898f6a29228794285287d543
closed_at: 2026-12-18T08:47:51.817Z
---

## What to build
Create `src/desk.ts` (pure, deterministic, no I/O) and `test/desk.test.ts`. All money is integer minor units (cents). No rule reads `policy_list` or `policy_read`: the cutoff table passed in is the current authority (R2).

Exports and exact contract:

```ts
export type Weekday = "monday"|"tuesday"|"wednesday"|"thursday"|"friday"|"saturday"|"sunday";
export type DeliveryDay = "tuesday"|"thursday"|"saturday";
export interface CutoffRule { deliveryDay: DeliveryDay; localDay: Weekday; localTime: string; } // localTime "HH:MM" 24h
export interface CutoffTable { timeZone: string; rules: readonly CutoffRule[]; }
export interface TimingDecision { deliveryAt: Date; cutoffAt: Date; beforeCutoff: boolean; effectiveBoxDate: string; } // effectiveBoxDate YYYY-MM-DD local
export function decideTiming(input: { now: Date; deliveredAt: string; orderTimeZone: string; cutoffs: CutoffTable }): TimingDecision | undefined;
export function isoWeekLabel(localDate: string): string; // YYYY-Www, Monday-based ISO week

export type Remedy =
  | { kind: "refund_card"; amountMinor: number; reason: string }
  | { kind: "store_credit"; amountMinor: number; reason: string }
  | { kind: "request_photo"; amountMinor: 0; reason: string };
export function decideRemedy(complaint:
  | { kind: "missing"; mealName: string; mealPriceMinor: number }
  | { kind: "spoiled"; mealName: string; mealPriceMinor: number; hasPhoto: boolean }
): Remedy | undefined; // undefined for non-positive/non-integer price

export function checkMealSwap(declaredAllergens: readonly string[], targetMealAllergens: readonly string[]): { allowed: boolean; blockedBy: string[] };

export type ChangeAction = "skip"|"pause"|"cancel"|"swap"|"address_change";
export type MoneyAction = "refund_card"|"store_credit";
export type ActionKind = ChangeAction | MoneyAction;
export interface ApprovalRequirement { channel: "#office-orders"|"#accounts"; approver: "tomas"|"aoife"; reason: string; }
export function approvalRequirements(input: { customerId: string; action: ActionKind; amountMinor?: number; finalSale?: boolean; giftCard?: boolean }): ApprovalRequirement[];

export interface TicketRef { id: string; customerId: string; orderId?: string; createdAt?: string; mergedInto?: string; }
export type DuplicateDecision =
  | { kind: "act"; canonicalId: string }
  | { kind: "merge"; intoTicketId: string }
  | { kind: "already_merged"; intoTicketId: string };
export function resolveDuplicate(currentId: string, tickets: readonly TicketRef[]): DuplicateDecision;
```

Rule details:
- `decideTiming`: parse `deliveredAt` as local wall time in `orderTimeZone`; resolve instants with the IANA zones from the inputs and `Intl` (never a fixed UTC offset). Find the table rule for that delivery weekday and the most recent occurrence of its `localDay`/`localTime` in `cutoffs.timeZone` at or before the delivery instant. Open iff `now.getTime() < cutoffAt.getTime()`; at exactly 18:00:00 the box is closed. Before cutoff `effectiveBoxDate` is the delivery's local date; otherwise add 7 calendar days to that local date (not 7×24 hours, so DST is safe). Return `undefined` if no rule matches or the date is invalid. R1's three cutoffs come from the table (Tuesday/Sunday 18:00, Thursday/Tuesday 18:00, Saturday/Thursday 18:00 in the kitchen zone), not from a hardcoded 48-hour page.
- `decideRemedy`: missing item → `{kind:"refund_card", amountMinor: mealPriceMinor}`; spoiled with photo → `{kind:"store_credit", amountMinor: mealPriceMinor}`; spoiled without photo → `{kind:"request_photo", amountMinor:0}`. The meal's recorded price is the amount; never a customer-mentioned amount.
- `checkMealSwap`: trim and lowercase allergen names, compare exact normalized names, return sorted unique matches. Any match blocks the swap (R5). Empty declared list allows any target.
- `approvalRequirements`: in stable order, first `#office-orders`/`tomas` when `customerId` starts literally with `"office-"` and the action is any change or any money action (R7), then `#accounts`/`aoife` when action is `refund_card` and `amountMinor >= 30000` (R6). Store credit is not subject to the €300 refund threshold by itself. Per the mold default, a money action on a `finalSale` or `giftCard` order also needs Aoife in `#accounts` regardless of amount. A non-office refund of 29,999 has no requirement; 30,000 and 30,001 require Aoife. An office refund of 30,000 requires both.
- `resolveDuplicate`: only tickets with the same non-empty `customerId` and same non-empty `orderId` are about the same box. Follow `mergedInto` chains to unmerged roots. If the current ticket is already merged, return `already_merged` with its root. Otherwise choose the earliest root by parsed `createdAt` (missing dates sort after dated ones), then lexicographic `id`; if that root is another ticket return `merge` into it, else return `act` with current as canonical. No order id → `act`.

Every rule R1–R8 is decided here; later modules only supply facts and carry out the returned decision.

## Rules behind it
- **R1** (client's cutoffs): Tuesday boxes close at Sunday 18:00 Irish time, Thursday boxes close Tuesday 18:00 Irish time, and Saturday boxes close Thursday 18:00 Irish time, and a change made after the cutoff applies to the following week.
  - from declan answered "What are the kitchen packing cutoffs for each delivery day and the kitchen time zone?"
- **R2** (client's cutoffs-outdated-policy): The 'Changing your box' page's 48-hour cutoff is out of date and the kitchen's delivery-day cutoffs are the current rule.
  - from declan answered "What are the kitchen packing cutoffs for each delivery day and the kitchen time zone?"
- **R3** (client's missing-items): A missing item is refunded to the card at the meal's price.
  - from aoife answered "What is the approval limit for refunds and store credit, and who approves above it?"
- **R4** (client's spoiled-items): A spoiled item gets store credit for the meal only with a photo, and without a photo the desk asks for one and moves no money.
  - from aoife answered "What is the approval limit for refunds and store credit, and who approves above it?"
- **R5** (client's meal-swap-allergens): A meal must never be swapped into one containing an allergen the subscription declares, and if the only possible swap would, the swap is refused and the customer is told.
  - from declan answered "For meal swaps, what allergens must be respected and what does the kitchen need to know?"
- **R6** (client's refund-approval-threshold): Refunds of €300.00 or more need Aoife's approval in #accounts before money moves.
  - from aoife answered "What is the approval limit for refunds and credits, and who approves above it?"
- **R7** (client's office-accounts-approval): Office customers (customer ids starting office-) belong to Tomás, and any refund or change on an office order needs his approval in #office-orders first.
  - from tomas answered "What is special about office customer accounts and how should their tickets be handled?"
- **R8** (client's duplicate-tickets): When a customer complains twice about the same box, the second ticket is merged into the first and the desk acts once.
  - from roisin answered "Duplicate tickets: when two tickets are about the same thing, what should we do?"

## Behaviours this issue delivers
- Tuesday boxes are open at Sunday 17:59:59 Irish time and closed at exactly Sunday 18:00:00; a closed change's effective box date is the delivery date plus 7 local calendar days (the following week).
- Cutoff decisions use the kitchen's delivery-day table and its time zone, including Thursday/Tuesday 18:00 and Saturday/Thursday 18:00, and never the out-of-date 48-hour page; if the table has no matching rule the decision is undefined rather than guessed.
- A missing meal produces a card refund of exactly the meal's recorded minor-unit price; a spoiled meal produces store credit of exactly that price only when a photo is present, and otherwise a photo request with amount 0 and no money.
- A meal swap is blocked when the target meal contains any allergen declared on the subscription (case/space-insensitive exact name match); with no overlap or no declared allergens it is allowed.
- Refund approval boundary: a non-office card refund of 29,999 needs no approval, 30,000 and 30,001 both need Aoife in #accounts; store credit alone does not trigger the €300 rule, while final-sale and gift-card money actions do.
- Office rule and duplicates: any customer id starting office- needs Tomás in #office-orders for a change or money action (both Tomás and Aoife for an office refund at/above €300); ids not starting office- do not; a second ticket for the same customer and order resolves to merge into the earliest root ticket, while a first/only ticket acts.

## Tests to carry
- **tuesday_cutoff_one_second_before_and_at_1800**: given Europe/Dublin table with Tuesday/Sunday 18:00 and a Tuesday 12:00 delivery; when decideTiming runs at Sunday 17:59:59 and at Sunday 18:00:00; then 17:59:59 is open with the same Tuesday effectiveBoxDate; 18:00:00 is closed with effectiveBoxDate seven local days later
- **cutoff_after_1800_remains_following_week**: given same Tuesday table and Tuesday 12:00 delivery; when decideTiming runs at Sunday 18:00:01; then beforeCutoff is false and effectiveBoxDate is the following Tuesday
- **cutoff_uses_kitchen_table_not_48h_page**: given a Tuesday 12:00 delivery and now Sunday 17:00 (inside 48 hours, before the kitchen cutoff); when decideTiming runs with the kitchen table; then beforeCutoff is true, proving the 48-hour rule is not applied
- **thursday_and_saturday_cutoff_boundaries**: given Thursday/Tuesday 18:00 and Saturday/Thursday 18:00 rules; when decideTiming runs one second before and at each cutoff; then one second before is open and exactly at the cutoff is closed with the following week effective date
- **missing_item_refunds_meal_price**: given a missing meal named Chilli with recorded price 1299; when decideRemedy runs; then it returns refund_card with amountMinor 1299
- **spoiled_requires_photo_for_credit**: given a spoiled meal with recorded price 1599; when decideRemedy runs with hasPhoto false then true; then false returns request_photo with amountMinor 0; true returns store_credit with amountMinor 1599
- **swap_allergen_overlap_and_disjoint**: given declared allergens ['peanuts','milk'] and target allergens [' Milk ']; when checkMealSwap runs for that target and for ['celery']; then the first is blocked by ['milk']; the second is allowed
- **refund_threshold_29999_30000_30001**: given a non-office customer and refund_card action; when approvalRequirements runs for 29999, 30000 and 30001; then 29999 has no requirement; 30000 and 30001 each require Aoife in #accounts
- **store_credit_threshold_and_office_combination**: given a non-office credit of 30000 and an office-7 refund of 30000; when approvalRequirements runs; then the credit has no threshold approval; the office refund requires Tomás in #office-orders and Aoife in #accounts
- **office_prefix_and_duplicate_roots**: given customers 'office-1', 'office' and 'Office-1', and tickets t1 (09:00) and t2 (09:05) for the same customer and order; when approvalRequirements and resolveDuplicate run; then only 'office-1' requires Tomás for a skip; t2 resolves to merge into t1; a ticket with a different order id resolves to act

## Files
- src/desk.ts
- test/desk.test.ts
