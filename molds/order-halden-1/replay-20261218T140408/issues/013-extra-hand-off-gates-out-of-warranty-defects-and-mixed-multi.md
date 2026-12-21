---
id: 13
title: "Extra hand-off gates: out-of-warranty defects and mixed multi-line outcomes are handed to a person citing R11"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:39:43.052Z
closed_by_commit: 84b1d98e640fde351f343f9855e86595ef49f3b3
closed_at: 2026-12-18T14:51:52.018Z
---

## What to fix
src/policy.ts:151-154 hands a defect outside the one-year warranty to a person with clause R11 instead of deciding under R3 (refuse or otherwise handle it, since R5/R3 states the one-year coverage); src/ticket-flow.ts:609-616 hands off 'mixed return outcomes require a person' whenever selected lines get different outcomes (for example one final-sale refusal and one eligible day-0-30 refund, or one replacement and one refund), and both handoff paths send the R11 reply (src/replies.ts:36-39) even though R11 lists only injury/safety, legal threat, open dispute and >3 returns in 90 days. AGENTS.md requires handing to a person only for the hand-off reasons the rules name; apply each target's own rule (refuse ineligible lines, process eligible lines once, combine totals for approval) instead of inventing extra hand-offs and mis-citing R11.

## Rules behind it
- **R5**: Rule R3: an item defective in normal use is covered for 1 year from delivery, whether worn or not.
- **R15**: Rule R11: an injury or safety incident, a legal threat, an open payment dispute, or more than 3 returns by the same customer in the last 90 days is handed to a person and the software makes no decision at all.
- **R18**: Customer replies are plain and short, name the clause the decision rests on (such as R1 or R5), and end with the sign-off Halden Trail Support.

## What the verification found
- **R5** (met): src/domain.ts:399-409 withinDefectWarranty covers through the first anniversary inclusive (including Feb 29 -> Feb 28); src/policy.ts:130-149 checks defect && defectCovered first, before finalSale, usedOrWorn and timing, so worn defective items within 1 year are covered.
- **R15** (met): src/facts.ts:110-138 reads explicit injury/safety and legal-threat flags with boundary wording excluding blisters/discomfort/fit/skin irritation/dissatisfaction; src/ticket-flow.ts:352-361 hands off on safety/legal before any order lookup; 433-435 hands off on openDispute; 453-455 hands off when returnsIn90 > 3; handoff at 340-350 only notes, replies citing R11, sets with_person and moves no money/label.
- **R18** (met): src/replies.ts:3-7 finish() appends 'Halden Trail Support' to every customer reply builder; builders cite clauses (R9 at 32, R11 at 38, R4/R2 at 50-56, R1/R5 at 69-71, R2/R5 at 124, R10 at 136-144); src/continuations.ts approval rejection reply includes '(R10)' and SIGN_OFF at 674-678; approvedReplyText appends SIGN_OFF at 544.
