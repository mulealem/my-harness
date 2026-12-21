---
id: 1
title: "Domain types, world-record parsing, integer-cent money and date rules"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: plan
created_at: 2026-12-18T14:08:49.392Z
closed_by_commit: 1631886f819a946abbe49bf035738393fdc5f482
closed_at: 2026-12-18T14:10:50.170Z
---

## What to build
Create `src/domain.ts` as pure code with no I/O. Export `Minor = number` (integer US cents), `TargetRef {lineId; partId?}`, `TicketRecord`, `OrderRecord`, `OrderLine`, `KitPart`, and the shared `PlannedMovement`, `TicketPlan`, `PendingOffer` and `PendingApproval` shapes used later. `toMinor(value)` must call `moneyToMinor(value, 'major')` because the world's `price_paid`, `shipping_fee`, `list_price`, `amount` and approval amounts are US-dollar major numbers to the cent (also accept numeric strings); `toMajor(minor)` returns a dollar number rounded to cents (1667 -> 16.67). Prices are tax-inclusive (R2): never add or remove tax. `parseTicket(raw)` and `parseOrder(raw)` use `unwrapRecord` and the tolerant readers, accept flat or nested records and common aliases, default optional booleans to false and missing lists to [], and leave required facts (`deliveryDate`, line `pricePaid`, `shippingFee`, `lines`) undefined rather than throwing so the flow can hand off. Date helpers use UTC calendar dates from `YYYY-MM-DD` delivery dates and `virtual_now`: `daysSinceDelivery(delivery, at)` counts the delivery date as day 0; `withinReturnWindow(delivery, at, lastDay)` is inclusive 0..lastDay; `withinDefectWarranty(delivery, at)` is true through the first calendar anniversary of delivery inclusive (Feb 29 maps to Feb 28 in a non-leap year) and false the next day. Export the constants `RETURN_WINDOW_DAYS=30`, `LATE_LAST_DAY=60`, `RETURNS_WINDOW_DAYS=90`, `MAX_RETURNS=3`, `LABEL_FEE_MINOR=800`, `APPROVAL_THRESHOLD_MINOR=25000`. Keep `PlannedMovement`/`TicketPlan`/pending shapes generic: a plan carries `ticketId`, `orderId`, ordered movements (`refund`, `shipping_refund`, `credit`, `exchange`, `replacement`, `label`), `replyText`, `successStatus`, `approvalAmountMinor` and the idempotency keys to reuse.

## Rules behind it
- **R1** (client's R1): Rule R1: unused items in original condition returned within 30 days of delivery get a full refund to the original payment method, with the day of delivery counted as day 0 so day 30 is inside the window and day 31 is outside.
  - from ivy answered "What is the return window — how many days from delivery can a customer return an item, and is the last day included?"
- **R2** (client's R1): Prices include tax.
  - from ivy answered "What is the return window — how many days from delivery can a customer return an item, and is the last day included?"
- **R5** (client's R3): Rule R3: an item defective in normal use is covered for 1 year from delivery, whether worn or not.
  - from ivy answered "What does the policy say about defective or damaged items?"

## Behaviours this issue delivers
- Flat and nested world records normalize through `unwrapRecord`; optional flags default false and missing optional fields never throw, while missing required facts remain undefined for handoff.
- All money is stored as integer cents using `moneyToMinor(value, 'major')`: 59.99 -> 5999, '12.50' -> 1250, 250 -> 25000; `toMajor(1667)` is 16.67, and tax-inclusive prices are never grossed up or down.
- `daysSinceDelivery` uses UTC dates with the delivery date as day 0: delivery 2025-01-01 gives Jan 1=0, Jan 31=30, Feb 1=31, Mar 2=60 and Mar 3=61.
- `withinReturnWindow(delivery, at, lastDay)` is true at day 0 and at exactly `lastDay` and false one day later: with 30, day 30 is true and day 31 false; with 60, day 60 is true and day 61 false.
- Defect warranty is inclusive through the first calendar anniversary and false the next day, including the Feb 29 -> Feb 28 case.

## Tests to carry
- **flat_and_nested_records_normalize_tolerantly**: given A flat order and a wrapped {order:{...}} with aliases and absent optional flags; when parseTicket/parseOrder run; then ids, lines, kit parts and money normalize from either shape, absent booleans default false, and no optional field throws
- **usd_major_money_becomes_integer_cents_without_tax**: given Values 59.99, '12.50', 250 and minor 1667; when toMinor and toMajor run; then they become 5999, 1250 and 25000, round-trip to 59.99/12.50/250.00, and no tax is added or removed
- **delivery_day_zero_and_window_edges**: given Delivery 2025-01-01 and checks on Jan 1, Jan 31, Feb 1, Mar 2 and Mar 3; when daysSinceDelivery and withinReturnWindow run; then the day numbers are 0, 30, 31, 60 and 61; day 30 is inside the 30-day window and day 31 outside; day 60 is inside the 60-day window and day 61 outside
- **defect_warranty_anniversary_and_leap_day**: given Delivery 2025-03-10 and delivery 2024-02-29; when withinDefectWarranty runs on the anniversary and the following day; then 2026-03-10 is covered and 2026-03-11 is not; 2025-02-28 is covered for the leap-day delivery and 2025-03-01 is not
- **missing_required_facts_are_undefined_not_thrown**: given An order missing delivery_date and a line missing price_paid; when parseOrder runs; then it returns without throwing and leaves those required facts undefined for the flow to hand off

## Files
- src/domain.ts
- test/domain.test.ts
