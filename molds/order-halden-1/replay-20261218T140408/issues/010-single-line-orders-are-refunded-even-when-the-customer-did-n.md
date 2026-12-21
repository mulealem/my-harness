---
id: 10
title: "Single-line orders are refunded even when the customer did not request a return or report an item problem"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:39:42.608Z
closed_by_commit: 576607ac12af89513126e70cffbae5c3dfcd6315
closed_at: 2026-12-18T14:45:07.467Z
---

## What to fix
src/facts.ts:414-419 defaults any single-line order to returning the whole line when no line/part was named, and src/ticket-flow.ts:468-470 repeats the same single-line default; the computed wantsReturnRemedy fact (src/facts.ts:262-266, 429) is never read anywhere. As a result any ticket on a single-line order within 30 days (for example 'Where is my order?' or 'I do not want a refund, just asking about care instructions') gets a refund minus the $8 fee, a label, a solved status and a 'refund issued' reply. That is an unrequested refund that breaks R1 policy and can corrupt the zero-policy-breaking-refund goal. Require the message to ask for a return/refund/exchange/replacement/repair or state a defect/damage/wrong-item problem before defaulting the target or applying a return remedy; for unrelated messages, reply/route without moving money or issuing a label. Do not use this as a blanket hand-off gate for problem tickets (a defect/damage/wrong-item complaint should still be handled under the rules).

## Rules behind it
- **R1**: Rule R1: unused items in original condition returned within 30 days of delivery get a full refund to the original payment method, with the day of delivery counted as day 0 so day 30 is inside the window and day 31 is outside.

## What the verification found
- **R1** (met): src/domain.ts:382-393 daysSinceDelivery/withinReturnWindow count whole UTC days with delivery as day 0; src/policy.ts:87-93 timingFor maps <=30 to day_0_30 (day 30 inside, day 31 late); src/policy.ts:166-176 day_0_30 returns a refund to the customer; src/amounts.ts:284-315 pays remaining line balance; src/replies.ts:68-80 states the refund and cites R1.
