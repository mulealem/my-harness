---
id: 19
title: "Approved webhook ignores out-of-stock replacement results"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:58:44.726Z
closed_by_commit: 6eb8c93d87763a8f91af269a4c044bda59a00a59
closed_at: 2026-12-18T15:06:35.174Z
---

## What to fix
src/continuations.ts:695-718 treats executePlan returning ok as full success even if a payments_replacement movement returned status out_of_stock (src/effects.ts:1031-1039 stops before the label but still returns ok). It then replies with approvedReplyText (570-576, 'A replacement has been arranged'), sets solved, and never falls back to the R6 refund. Inspect replacement results on approval continuation, refund the out-of-stock line (requesting approval again if the resulting ticket total exceeds $250) or leave it truthfully with a person, and do not send a shipped-replacement reply when none shipped.

## Rules behind it
- **R6**: Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.

## What the verification found
- **R6** (not_met): The ordinary branches are present (src/policy.ts:131-149 replacement when stock>0/unknown and not declined, refund otherwise; src/ticket-flow.ts:1001-1068 handles an out_of_stock result), but the fallback is wrong in three real cases: (a) src/effects.ts:923-939 executes shipping_refund before replacement and 1031-1039 breaks on the first out_of_stock; src/ticket-flow.ts:1016-1067 then re-quotes a refund for all targets, refunding lines whose replacements already shipped; (b) when the fallback quote exceeds $250, src/ticket-flow.ts:1023-1046 just notes and sets with_person, never requesting approval or refunding; (c) src/continuations.ts:695-718 treats an approved plan as successful even when payments_replacement returned out_of_stock and replies 'A replacement has been arranged'.
