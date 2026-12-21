---
id: 17
title: "Out-of-stock replacement fallback refunds lines whose replacements already shipped"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:58:44.552Z
closed_by_commit: cee5612d4f4fc3a23f007dd67ee85df83ab24f3b
closed_at: 2026-12-18T15:02:56.119Z
---

## What to fix
For a multi-line defect ticket in the replacement path, src/effects.ts:923-939 executes replacements in order and breaks at the first payments_replacement result with status out_of_stock (1031-1039), after earlier replacements have already returned shipped. src/ticket-flow.ts:1016-1067 then recomputes a refund for all original targets and executes it, so a line that already received a replacement also receives a full refund. Fall back only for the specific target line(s) whose replacement actually returned out_of_stock, and never emit an item refund for a line already replaced; track the replacement result per line and keep one remedy per line.

## Rules behind it
- **R6**: Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.

## What the verification found
- **R6** (not_met): The ordinary branches are present (src/policy.ts:131-149 replacement when stock>0/unknown and not declined, refund otherwise; src/ticket-flow.ts:1001-1068 handles an out_of_stock result), but the fallback is wrong in three real cases: (a) src/effects.ts:923-939 executes shipping_refund before replacement and 1031-1039 breaks on the first out_of_stock; src/ticket-flow.ts:1016-1067 then re-quotes a refund for all targets, refunding lines whose replacements already shipped; (b) when the fallback quote exceeds $250, src/ticket-flow.ts:1023-1046 just notes and sets with_person, never requesting approval or refunding; (c) src/continuations.ts:695-718 treats an approved plan as successful even when payments_replacement returned out_of_stock and replies 'A replacement has been arranged'.
