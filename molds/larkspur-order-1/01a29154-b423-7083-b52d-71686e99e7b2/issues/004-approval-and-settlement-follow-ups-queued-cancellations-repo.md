---
id: 4
title: "Approval and settlement follow-ups, queued cancellations, report and release"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: plan
created_at: 2026-12-20T02:46:54.422Z
closed_by_commit: c52f36cefa06bb64c42c8d30b23fda7004cbe0ab
closed_at: 2026-12-20T03:10:35.834Z
---

## What to build
Create `src/followup.ts`, `src/routine.ts` and `test/followup.test.ts`; add only delegation from the existing `handleWebhook` and delivery dispatch in `src/flow.ts` to these modules. Keep the call contract exact: `teamchat_get_approval {approval_id}`; the same effect tools and fields specified for `src/effects.ts`; `kitchen_file_packing_report {week, summary, idempotency_key}`; and `report_change_live {order_id, version, commit_sha}` with `endpoints` supplied only when they changed. Amounts are integer minor units; do not rename fields or send extras. All writes run through `once`; webhook dedupe uses the semantic event, not the webhook id, because the same event can arrive under different ids.

For `approval.decided`, read approval_id and decision from data, verify the current state with `teamchat_get_approval`, and look up the pending plan stored by ticket and approval id. Pending changes nothing. A rejection executes no plan effect even if another required approval was approved; it records the refusal on the ticket, leaves the ticket open for a person (not solved), and sends one reply that the request could not be approved. Approval of one of two requirements does nothing yet. When every required approval is approved, execute the remaining plan once; a plan containing a card refund then waits for `refund.settled` before the refunded reply and solved status. A plan with no refund executes, replies and solves now. For `refund.settled`, match the event to the one stored unsettled refund for the order or its stable refund reference, mark settlement in the journal, and only then reply that the refund is settled and solve, provided all approvals are approved. A duplicate approval or settlement event under any webhook id repeats no effect and no reply. Do not treat a pending refund as settled from the approval alone.

`routine.ts` handles the `schedule.packing_report` job. Use payload.week for the `week` field; if absent derive the ISO week of virtual_now in Europe/Dublin and record that fallback. The summary is built from the durable ticket ledger for that week, counting only the earliest handled ticket of each duplicate group, grouped by the order's delivery day (tue/thu/sat) and by skips, pauses, cancellations, swaps, address changes, missing items and spoiled items; unresolved and approval-refused tickets may be counted as needing attention but never as completed. Keep the summary under 2000 characters by giving one compact count line per delivery day. File exactly once per week even if the job is retried, through `kitchen_file_packing_report`; a job without a usable week files nothing and returns a rejected summary. The same routine invocation drains queued after-cutoff cancellations whose packed delivery time has passed, calling `subscription_cancel` once and recording completion; it never runs a queued cancellation before that delivery time. For a change-order release, the deployment step outside this service's customer flow performs the harness's submit_order build; once that new version is actually serving and its health check passes, call `report_change_live` with the change order_id, new version and commit_sha once. Do not report live before that point, and omit endpoints unless changed. A report of the same release repeats no call.

## Rules behind it
- **R2**: A box change requested after the delivery day's packing cutoff applies to the following week.
  - from declan answered "What does the kitchen need from the box desk, including the weekly packing report — what should it contain and when should it be filed?"
- **R6**: Refunds of €300.00 or more need Aoife's approval in #accounts before any money moves.
  - from aoife answered "What is the approval limit for refunds and credits, and who approves above it?"
- **R11**: Any refund or change on an office order (customer ids starting office-) needs Tomás's approval in #office-orders first.
  - from tomas answered "What do office customers' orders and tickets look like, and what requests do they send?"
- **R12**: Customer replies are short, warm and signed 'The Larkspur Pantry team'.
  - from roisin answered "What should a reply to a customer say and how should it be signed off?"

## Behaviours this issue delivers
- An approval.decided event is verified with `teamchat_get_approval`; approved plans execute only when every required approval is approved, pending or partial approval executes nothing, and a rejection executes nothing, keeps the ticket open and sends one refusal reply.
- A regular-change plan finalises once all approvals are approved, while a card-refund plan does not reply that money is settled or solve until its matching `refund.settled` event marks settlement; duplicate approval or settlement events under any webhook ids repeat no effect or reply.
- A queued after-cutoff cancellation calls `subscription_cancel` once only after the packed delivery's time has passed and never before it.
- The packing report job files one report for the supplied week (or the recorded Europe/Dublin ISO-week fallback) with counts by delivery day and request type, deduplicates repeated jobs and keeps the summary within 2000 characters.
- A change-order release is reported with `report_change_live` exactly once with order_id, version and commit_sha only after the new version is serving and healthy; endpoints are sent only when changed, and nothing is reported before that.
- Customer messages produced by follow-ups keep the exact 'The Larkspur Pantry team' sign-off and state only what was approved, refused or settled.

## Tests to carry
- **approval-approved-executes-once**: given a pending office address change with one approval and an approved decision for it; when the approval.decided event is handled twice under different webhook ids; then teamchat_get_approval is checked, orders_update_address runs once, the ticket is solved once and no effect repeats
- **single-approval-insufficient**: given a final-sale office complaint with both `#accounts` and `#office-orders` requirements and only `#accounts` approved; when approval.decided is handled; then no effect and no completion reply run and the ticket stays pending
- **approval-rejected-moves-nothing**: given a pending 30000-minor refund and a rejected decision; when the event is handled; then payments_refund is not called, no money moves, the ticket stays open for a person and one reply says it could not be approved with the exact sign-off
- **refund-waits-for-settlement**: given an approved 30000-minor refund with no refund.settled event yet; when approval.decided is handled; then payments_refund runs once, the ticket stays pending and no reply claims the refund has settled
- **settlement-completes-refund**: given the same approved refund now with its matching refund.settled event arriving twice; when the events are handled; then settlement is recorded once, the customer is told it is settled, the ticket is solved once and no second refund is made
- **queued-cancel-not-early**: given a cancellation queued after Thursday's cutoff for a Saturday delivery; when the routine runs before Saturday delivery time and again after it; then subscription_cancel is not called before delivery and is called once after delivery
- **packing-report-counts-and-idempotence**: given handled ledger entries for Tuesday and Thursday including one duplicate group, a queued cancel, a missing item and an unresolved ticket, and job week 2026-W11; when the schedule.packing_report job is delivered twice; then kitchen_file_packing_report is called once with week 2026-W11, per-day counts by type, the duplicate counted once, the unresolved ticket not counted as completed, and summary length at most 2000
- **packing-report-missing-week-fallback**: given a packing report job with no week at virtual_now 2026-03-09T09:00Z; when the routine runs; then it uses and records the Europe/Dublin ISO week 2026-W11
- **change-release-live-once**: given a change-order build with order id change-1, version 2.0.0 and commit sha abc1234 that has passed its post-deploy health check; when the release routine runs twice; then report_change_live is called once with exactly order_id, version and commit_sha and no endpoints field
- **change-release-not-before-live**: given the same build before its health check succeeds; when the release routine is invoked; then report_change_live is not called

## Files
- src/followup.ts
- src/routine.ts
- src/flow.ts
- test/followup.test.ts
