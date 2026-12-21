---
id: 10
title: "Ticket hydration requires subscription and payments records for every request"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:13:35.843Z
closed_by_commit: b3ecdd2a50fd31f6ba8d16e7cf73167f4e9db9ec
closed_at: 2026-12-20T03:28:05.515Z
---

## What to fix
src/facts.ts:1019-1047 returns unresolved 'record' if orders_get_subscription or payments_get yields nothing, before decide runs. As a result an address change (or missing/spoiled item refund) on an order without a subscription, or a non-money request while payments is unavailable, is left open with no action even though it could be handled from the order's own fields/lines. Require a subscription only for swap/skip/pause/cancel, and require payments only where a money remedy or remaining check is needed; otherwise use the order record and respond safely without moving money.

## Rules behind it
- **R2**: A box change requested after the delivery day's packing cutoff applies to the following week.
- **R7**: Missing items are refunded to the card at the meal's price.

## What the verification found
- **R2** (not_met): src/rules.ts:658-716 computes target and sets skip week from next week and cancel queueAfterCutoff; src/flow.ts:496-511 updates next-week order for address, but queued after-cutoff cancellations are only drained inside handlePackingReportRequest (src/routine.ts:403-405), and drainQueuedCancellations waits until deliveryTimePassed (src/routine.ts:306-369) so the Monday 09:00 packing_report job runs before Tuesday/Thursday delivery times and the queued cancel is never executed; approved office cancellations execute immediately in src/followup.ts:315-319 ignoring queueAfterCutoff/target. After-cutoff swaps also ignore the computed target. Fixes needed to apply changes to the following week.
- **R7** (not_met): Happy path is implemented: src/rules.ts:602-639 computes refund at order line price (qty default 1) and src/flow.ts:370-405 calls payments_refund with minor units. But src/rules.ts:611-617 holds for review whenever computed amount exceeds payments.remaining instead of capping to remaining (tests above-remaining-held and missing-amount-above-remaining assert the wrong behavior); whole-box non-delivery and unnamed/allergen reports produce no itemNames (src/facts.ts:461-503, src/rules.ts:558-579) and are handed off; summary-only orders with no lines never match subscription meals; quantity parsing and mandatory subscription/payments also block valid claims.
