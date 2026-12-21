---
id: 14
title: "Customer-returns lookup failure is silently treated as zero returns"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:39:43.214Z
closed_by_commit: df2946003d1a087143238de8c5a62c128be40d66
closed_at: 2026-12-18T14:52:43.900Z
---

## What to fix
src/ticket-flow.ts:440-452 wraps helpdesk_customer_returns in try/catch and sets returnsIn90 = 0 on error (and also defaults to 0 when the field is missing), then proceeds to refund/credit. A customer with more than 3 returns in 90 days whose lookup fails is therefore given a decision instead of being handed to a person under R11/R16, and the risk screen fails open. On a lookup error, do not decide: leave the ticket pending/with_person and move no money or label. Also default only a confirmed 'returns: 0' response, not any missing/errored value.

## Rules behind it
- **R15**: Rule R11: an injury or safety incident, a legal threat, an open payment dispute, or more than 3 returns by the same customer in the last 90 days is handed to a person and the software makes no decision at all.
- **R16**: More than 3 returns by the same customer in the last 90 days goes to a person as part of R11, using the help desk's customer-returns lookup for the count.

## What the verification found
- **R15** (met): src/facts.ts:110-138 reads explicit injury/safety and legal-threat flags with boundary wording excluding blisters/discomfort/fit/skin irritation/dissatisfaction; src/ticket-flow.ts:352-361 hands off on safety/legal before any order lookup; 433-435 hands off on openDispute; 453-455 hands off when returnsIn90 > 3; handoff at 340-350 only notes, replies citing R11, sets with_person and moves no money/label.
- **R16** (met): src/ticket-flow.ts:437-455 calls helpdesk_customer_returns with customerId/email and days:90, reads the returns count and hands off when returnsIn90 > MAX_RETURNS (3); src/effects.ts:170-195 sends exact fields customer_id (or email) and days; src/policy.ts:236-244 handoffReasons uses strictly greater than 3; tests test/ticket-flow.test.ts:361-399 cover 3 vs 4.
