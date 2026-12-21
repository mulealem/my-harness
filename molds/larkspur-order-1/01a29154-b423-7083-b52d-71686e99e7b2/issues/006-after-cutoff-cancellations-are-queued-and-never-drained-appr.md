---
id: 6
title: "After-cutoff cancellations are queued and never drained; approved office cancellations ignore the cutoff"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:13:35.732Z
closed_by_commit: 98fd251d7656534f3cb3780d421296fae513e31c
closed_at: 2026-12-20T03:19:18.457Z
---

## What to fix
src/rules.ts:702-716 queues an after-cutoff cancellation (queueAfterCutoff/target next-week) and src/flow.ts:344-365 stores it, but drainQueuedCancellations is only invoked from handlePackingReportRequest (src/routine.ts:403-405), and it only cancels once deliveryTimePassed (src/routine.ts:306-369). The only schedule.packing_report job is Monday 09:00, which is before Tuesday/Thursday delivery times, so after-cutoff cancellations for those boxes are never executed and the ticket stays pending. In addition, an office cancellation after cutoff goes through approval and src/followup.ts:315-319 executeNonRefundPlan calls cancelSubscription immediately, ignoring plan.queueAfterCutoff and the stored target. Also, src/rules.ts:691-695 uses an explicitly mentioned week/date even when it names the already-packed current delivery. After-cutoff changes must actually take effect for the following week: drain queued cancellations at the appropriate later schedule/routine trigger, honour the queued/target state after approval, and shift an explicitly requested current-box skip to the following week.

## Rules behind it
- **R2**: A box change requested after the delivery day's packing cutoff applies to the following week.

## What the verification found
- **R2** (not_met): src/rules.ts:658-716 computes target and sets skip week from next week and cancel queueAfterCutoff; src/flow.ts:496-511 updates next-week order for address, but queued after-cutoff cancellations are only drained inside handlePackingReportRequest (src/routine.ts:403-405), and drainQueuedCancellations waits until deliveryTimePassed (src/routine.ts:306-369) so the Monday 09:00 packing_report job runs before Tuesday/Thursday delivery times and the queued cancel is never executed; approved office cancellations execute immediately in src/followup.ts:315-319 ignoring queueAfterCutoff/target. After-cutoff swaps also ignore the computed target. Fixes needed to apply changes to the following week.
