---
id: 12
title: "After-cutoff cancel/swap changes can remain queued forever and the customer gets no reply"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:37:39.823Z
closed_by_commit: efb1e34bf6ea453278c778753800490d1e6a5cb2
closed_at: 2026-12-20T03:41:56.939Z
---

## What to fix
After the packing cutoff, src/flow.ts:350-381 queues subscription-cancel and subscription-swap in the journal, sets the ticket pending, and does not call the subscription tool or reply to the customer. The only execution path is src/routine.ts:306-392 drainQueuedCancellations, invoked solely at the start of later /handle requests (src/flow.ts:192-194, src/routine.ts:426-428,632-634) and gated on deliveryTimePassed. There is no internal timer or guaranteed later job, and the Monday 09:00 packing report precedes Tue/Thu delivery times. If no unrelated request arrives after the delivery time, the change is never applied to the following week and the ticket stays pending with no customer reply. The product should itself ensure queued after-cutoff changes are executed for the following week (e.g. a persisted scheduled drain/retry or applying the change in a way that leaves the packed current box intact) and send the customer a signed reply explaining that it applies to the following week.

## Rules behind it
- **R2**: A box change requested after the delivery day's packing cutoff applies to the following week.

## What the verification found
- **R2** (not_met): src/rules.ts:211-224 computes target next-week after cutoff; skip/pause shift the week (src/rules.ts:758-808) and address updates the next-week order (src/flow.ts:514-529), but after-cutoff cancel/swap only writes a queued journal record (src/flow.ts:350-381, 477-496) with no subscription tool call and no customer reply. src/routine.ts:306-392 drains queued plans only when another /handle arrives with a later virtual_now and deliveryTimePassed is true (src/flow.ts:192-194, src/routine.ts:426-428,632-634). There is no timer/job, and the Monday packing_report is before Tue/Thu delivery times, so a queued cancel/swap with no later request never applies to the following week.
