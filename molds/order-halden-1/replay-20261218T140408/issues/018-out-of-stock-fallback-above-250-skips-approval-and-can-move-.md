---
id: 18
title: "Out-of-stock fallback above $250 skips approval and can move money first"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:58:44.620Z
closed_by_commit: e77f8ac8e230484a02d991602f3e1d0078acaab1
closed_at: 2026-12-18T15:04:42.748Z
---

## What to fix
In src/effects.ts:923-939 shipping_refund is executed before replacement, so when a replacement then returns out_of_stock a shipping refund has already been paid. In src/ticket-flow.ts:1001-1068 the fallback refund quote for the full item plus shipping is checked at 1023, but when it requires approval (> $250) or is blocked, the code only adds a note and sets with_person; it never calls teamchat_request_approval in #refund-approvals, never waits for approval.decided, and sends no customer reply. Do not issue the shipping refund before the replacement outcome is known (or before approval when the fallback will need it); for a >$250 fallback, compute the net item refund plus shipping refund once, request approval in #refund-approvals, return deferred/with_person, and execute the full fallback refund plus free label only after approval, with a proper signed reply.

## Rules behind it
- **R6**: Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.
- **R13**: Rule R10: any single refund or credit above $250 waits for approval in #refund-approvals, while $250 exactly does not.
- **R14**: Rule R10: the software asks for approval in the team chat and waits for the decision before any money moves.
- **R22**: Approval requests are sent to #refund-approvals in the team chat, and the software waits for the decision.

## What the verification found
- **R6** (not_met): The ordinary branches are present (src/policy.ts:131-149 replacement when stock>0/unknown and not declined, refund otherwise; src/ticket-flow.ts:1001-1068 handles an out_of_stock result), but the fallback is wrong in three real cases: (a) src/effects.ts:923-939 executes shipping_refund before replacement and 1031-1039 breaks on the first out_of_stock; src/ticket-flow.ts:1016-1067 then re-quotes a refund for all targets, refunding lines whose replacements already shipped; (b) when the fallback quote exceeds $250, src/ticket-flow.ts:1023-1046 just notes and sets with_person, never requesting approval or refunding; (c) src/continuations.ts:695-718 treats an approved plan as successful even when payments_replacement returned out_of_stock and replies 'A replacement has been arranged'.
- **R13** (not_met): The boundary arithmetic is correct on the ordinary quote path (src/domain.ts:12; src/amounts.ts:118-121,344-349 uses strictly >25000 on the net ticket total; tests cover $250.00 vs $250.01), but the out-of-stock defect fallback above $250 in src/ticket-flow.ts:1023-1046 never requests approval in #refund-approvals for the computed refund; it simply leaves the ticket with_person, and the initial replacement plan may already have moved a shipping refund.
- **R14** (not_met): Normal approval paths do wait (src/ticket-flow.ts:935-994 and src/continuations.ts:312-390 request approval, set pending/with_person and delay executePlan until the webhook), but in the out-of-stock fallback src/effects.ts:923-939 executes any shipping_refund before the replacement attempt, and src/ticket-flow.ts:1023-1046 then abandons a >$250 fallback without asking approval—so money has already moved and no approval decision is awaited.
- **R22** (not_met): Actual approval requests go to #refund-approvals and defer until approval.decided (src/ticket-flow.ts:935-994; src/continuations.ts:312-390,649-735), but the out-of-stock defect fallback that requires approval (src/ticket-flow.ts:1023-1046) sends no teamchat_request_approval at all and leaves the ticket with a person instead of waiting in #refund-approvals; approved replacement plans also ignore a later out_of_stock result (src/continuations.ts:695-718).
