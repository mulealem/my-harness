---
id: 1
title: "Domain types and pure box-desk rules"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: plan
created_at: 2026-12-20T02:46:54.402Z
closed_by_commit: 8d3c1b6af296755c1c841643b3e77d728c15e257
closed_at: 2026-12-20T02:52:39.504Z
---

## What to build
Create `src/types.ts`, `src/rules.ts` and `test/rules.test.ts`. Define in `types.ts`: `RequestKind` = skip|pause|cancel|address|swap|missing|spoiled|unknown; `TicketRecord` (id, customer, orderId, text, status, mergedInto, createdAt optional, priorTickets); `OrderFacts` (id, customer, deliveredAt local date-time, tz, finalSale, giftCard, address, items with name, priceMinor and quantity); `SubscriptionFacts` (id, customer, status, deliveryDay in tue|thu|sat, allergens, meals with name and allergens); `PaymentFacts` (paid, refunded, credited, remaining, all minor); `MessageFacts` (kind, item names, stated quantities, photo, swap candidate meals, explicit new address, requested week/until week, complaints); `RequestFacts` combining record facts and message facts with an `unresolved` reason; `ApprovalRequirement` (channel `#accounts` or `#office-orders`, reason, amountMinor); `EffectPlan` discriminated union for subscription change, address change, refund, credit, reply/status; and `Decision` = Apply(plan, target), RequestApprovals(plan, requirements), Refuse(reason), AskForPhoto, HoldForReview(reason), QueueAfterCutoff(plan).

`rules.ts` exports pure functions and no I/O: `packingCutoff(deliveryDay, deliveryDate, cutoffs, tz)` returning the cutoff instant; `targetFor(requestAtUtc, deliveryDate, cutoffs, tz)` returning current or next-week target (at the cutoff instant the box is packed, so the target is next week); `isoWeekLabel(instant, tz)` in `YYYY-Www` form using Europe/Dublin local dates; `requiredApprovals(kind, order, amountMinor)` returning zero, one or two requirements; `filterSafeSwaps(requestedMeals, subscription)`; and `decide(facts, nowUtc, cutoffs)` returning one `Decision`. Money is always integer minor units. The cutoff input is exactly the map `{tue, thu, sat}` and `tz` returned by `kitchen_get_cutoffs`; never hardcode cutoff times or consult the stale 'Changing your box' page. Do not add a 7-day complaint gate: the order's delivery date is recorded but does not cause rejection. A request without a photo for a spoiled item produces AskForPhoto and no money; with a photo it produces credit for the mentioned meal price times stated quantity (undefined quantity means one). Missing items produce a card refund at that same price. If no per-meal price exists, or a computed refund exceeds payments remaining, return HoldForReview and never substitute the order total or refund a partial amount. Final-sale and gift-card complaints produce an accounts eligibility requirement instead of an immediate remedy. Swap candidates that contain any declared allergen are removed; if safe candidates remain the first is applied, if none remain the decision is Refuse. Approval requirements: a card refund of 30000 minor or more adds `#accounts`; customer id starting `office-` adds `#office-orders` for any money movement or change; when both apply return both. A credit with no office customer does not get the amount-based accounts approval. Deduplicate two accounts reasons into one `#accounts` requirement so a final-sale €300+ complaint asks Aoife once. Shared source of truth for all later modules; callers pass facts and clock values in.

## Rules behind it
- **R1**: Tuesday boxes close at Sunday 18:00 Irish time, Thursday boxes at Tuesday 18:00, and Saturday boxes at Thursday 18:00.
  - from declan answered "What does the kitchen need from the box desk, including the weekly packing report — what should it contain and when should it be filed?"
- **R2**: A box change requested after the delivery day's packing cutoff applies to the following week.
  - from declan answered "What does the kitchen need from the box desk, including the weekly packing report — what should it contain and when should it be filed?"
- **R3**: The 48-hour change window stated on the 'Changing your box' policy page is out of date.
  - from declan answered "What does the kitchen need from the box desk, including the weekly packing report — what should it contain and when should it be filed?"
- **R4**: Never swap a meal into one that contains an allergen the subscription declares.
  - from declan answered "How do customer allergens affect what the kitchen packs, and what should the desk do when a customer reports an allergen?"
- **R5**: If the only requested swap would contain a declared allergen, refuse the swap and tell the customer.
  - from declan answered "How do customer allergens affect what the kitchen packs, and what should the desk do when a customer reports an allergen?"
- **R6**: Refunds of €300.00 or more need Aoife's approval in #accounts before any money moves.
  - from aoife answered "What is the approval limit for refunds and credits, and who approves above it?"
- **R7**: Missing items are refunded to the card at the meal's price.
  - from aoife answered "For a final sale order, what refund or credit can the customer get?"
- **R8**: Spoiled items get store credit for the meal only when a photo is provided.
  - from aoife answered "For a final sale order, what refund or credit can the customer get?"
- **R9**: For a spoiled item without a photo, ask the customer for a photo and move no money.
  - from aoife answered "For a final sale order, what refund or credit can the customer get?"
- **R11**: Any refund or change on an office order (customer ids starting office-) needs Tomás's approval in #office-orders first.
  - from tomas answered "What do office customers' orders and tickets look like, and what requests do they send?"

## Behaviours this issue delivers
- For a Tuesday box the cutoff is Sunday 18:00 Europe/Dublin: a request at 17:59 is current, at 18:00 and 18:01 is next week; the same exact/one-minute-either-side rule holds for Thursday boxes at Tuesday 18:00 and Saturday boxes at Thursday 18:00.
- Cutoffs are converted using Europe/Dublin, including Irish summer time, and are never derived from the 48-hour policy text.
- The stale 48-hour window and the unconfirmed 7-day window never reject a request; the cutoff map alone decides timing and the order's recorded delivery date is carried as fact.
- A swap is allowed only when the chosen meal's allergens do not intersect the subscription's declared allergens; if every requested candidate intersects, the only decision is Refuse and no swap alternative is invented.
- A missing item is refunded to card at meal price times quantity; a spoiled item asks for a photo when none is present and produces store credit at that same amount only when a photo is present.
- Card refunds add Aoife's `#accounts` approval at 30000 minor and above but not at 29999; customer ids beginning exactly `office-` add Tomás's `#office-orders` approval for every refund, credit or non-money change; if both conditions hold both requirements are returned.

## Tests to carry
- **tuesday-cutoff-boundary**: given cutoffs tue=sun 18:00, thu=tue 18:00, sat=thu 18:00 in Europe/Dublin and a Tuesday 10 March 2026 delivery; when targetFor is called at 2026-03-08T17:59Z, 18:00Z and 18:01Z; then the targets are current, next week and next week respectively
- **thursday-and-saturday-cutoff-table**: given the same cutoff map and March 2026 delivery dates; when requests are evaluated one minute before, exactly at and one minute after Tuesday 18:00 for Thursday and Thursday 18:00 for Saturday; then before is current and both at and after are next week in every row
- **irish-summer-time-cutoff**: given a July Thursday delivery whose cutoff is Tuesday 18:00 Europe/Dublin (17:00 UTC); when a request arrives at 16:59Z, 17:00Z and 17:01Z; then the targets are current, next week and next week
- **stale-48-hour-window-ignored**: given a Saturday delivery and a Thursday 10:00 Europe/Dublin request, only 32 hours before delivery but before the Thursday 18:00 cutoff; when decide evaluates a skip; then the target is current; no 48-hour rule is consulted
- **stale-7-day-window-not-a-gate**: given a missing-item complaint on an order delivered 8 days earlier; when decide runs; then it still returns the refund decision and records the order's delivery date rather than rejecting for age
- **allergen-safe-and-unsafe-swaps**: given a subscription declaring dairy and two requested meals, one containing dairy and one without it; when filterSafeSwaps and decide run; then the dairy meal is excluded and the safe meal is applied
- **only-requested-swap-unsafe**: given a subscription declaring nuts and only a requested meal containing nuts; when decide runs; then it returns Refuse and an empty effect plan
- **refund-approval-threshold**: given a non-office order and payments remaining above the amount; when requiredApprovals is called for card refunds of 29999, 30000 and 30001 minor; then 29999 has no requirement, while 30000 and 30001 both have one `#accounts` requirement
- **office-prefix-boundary**: given customer ids office-1, office and Office-1 and a non-money address change; when requiredApprovals is called; then office-1 needs `#office-orders`; office and Office-1 do not
- **both-approvals-required**: given an office-7 order with a 30000 minor card refund; when requiredApprovals runs; then it returns one `#accounts` and one `#office-orders` requirement
- **missing-item-price-not-order-total**: given an order total of 5000 minor with a missing meal priced at 1250 minor and stated quantity two; when decide runs; then the refund amount is 2500 minor
- **missing-price-held**: given a missing meal with no per-meal price in the order or subscription facts; when decide runs; then it returns HoldForReview and no money effect
- **spoiled-photo-boundary**: given the same meal priced at 1250 minor; when decide runs once with no photo and once with a photo; then no photo returns AskForPhoto with no money and a photo returns a 1250 minor credit
- **final-sale-and-gift-card-referral**: given orders marked finalSale or giftCard with a missing item; when decide runs; then each returns an accounts eligibility requirement and no immediate refund or credit
- **above-remaining-held**: given a missing meal priced at 1250 and payments remaining of 1250; when decide runs for amounts 1250 and a second computed amount 1251; then 1250 produces the refund and 1251 returns HoldForReview rather than a partial refund

## Files
- src/types.ts
- src/rules.ts
- test/rules.test.ts
