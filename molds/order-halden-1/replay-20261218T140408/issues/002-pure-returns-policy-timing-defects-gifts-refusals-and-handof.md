---
id: 2
title: "Pure returns policy: timing, defects, gifts, refusals and handoff triage"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: plan
created_at: 2026-12-18T14:08:49.409Z
closed_by_commit: d3d3b2c9e83f36fe14f6054029919a1bb28f5c5a
closed_at: 2026-12-18T14:12:09.132Z
---

## What to build
Create `src/policy.ts` over `domain.ts` with no I/O. Export `Timing = 'day_0_30'|'day_31_60'|'after_60'`, `timingFor(deliveryDate, at)` (using the domain day functions so day 30 is in `day_0_30`, day 31 in `day_31_60`, day 60 in `day_31_60` and day 61 in `after_60`), `TargetInput {timing; defect; defectCovered; damagedOnArrival; wrongItem; finalSale; usedOrWorn; stock; gift; replacementDeclined; lateChoice?: 'credit'|'exchange'}` and `TargetOutcome` with `kind` in `refund|replacement|exchange|late_offer|refuse|handoff`, a primary client-facing `clause` (R1 30-day, R2 late/after 60, R3 defect, R4 final sale, R8 gift, R11 handoff), optional `secondaryClauses`, `channel: 'refund'|'credit'` for money outcomes and `reason` for handoffs. Precedence: (1) a covered defect wins over final sale, wear and timing: replacement when `stock > 0` and not declined; full refund (gift -> store credit) when `stock === 0` or declined; (2) a defect outside the one-year warranty hands off; (3) final-sale non-defective is refused under R4; (4) used/worn non-defective hands off (no refund without a person, per the mold default); (5) day 0..30 unused gives refund to the original method, or credit when `gift`; (6) day 31..60 gives a `late_offer` of store credit or exchange (credit only for a gift), and a supplied `lateChoice` becomes `credit` or `exchange`; (7) after day 60 is refused under R2. There is no path that pays cash or a different card: the only money channels are the order refund and store credit (R10). Export `handoffReasons({safety, legal, openDispute, returnsIn90})`: any true safety/legal/open-dispute gives a reason, and returns count gives a reason only when strictly greater than 3 (3 allowed, 4 handed off). Export `CLIENT_CLAUSES` for replies and a `clausesFor(outcome)` helper so R5 (label/shipping) and R8 (gift) can be added to the primary clause without inventing R6/R7.

## Rules behind it
- **R1** (client's R1): Rule R1: unused items in original condition returned within 30 days of delivery get a full refund to the original payment method, with the day of delivery counted as day 0 so day 30 is inside the window and day 31 is outside.
  - from ivy answered "What is the return window — how many days from delivery can a customer return an item, and is the last day included?"
- **R3** (client's R2): Rule R2: unused items returned on day 31 through day 60 get store credit or an exchange, not a refund.
  - from ivy answered "What does the policy say about returns that arrive after the 30-day window — late returns?"
- **R4** (client's R2): Rule R2: after day 60 there is no return unless rule R3 applies.
  - from ivy answered "What does the policy say about returns that arrive after the 30-day window — late returns?"
- **R5** (client's R3): Rule R3: an item defective in normal use is covered for 1 year from delivery, whether worn or not.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R6** (client's R3): Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R7** (client's R4): Rule R4: final-sale items cannot be returned unless they are defective.
  - from ivy answered "What does the policy say about non-returnable or clearance items?"
- **R10**: Refunds go to the original payment method, never to another card and never in cash.
  - from tomas answered "What does the policy say about items that are worn or not in original condition?"
- **R11** (client's R8): Rule R8: a gift recipient gets store credit only.
  - from ivy answered "What does the policy say about gift orders?"
- **R15** (client's R11): Rule R11: an injury or safety incident, a legal threat, an open payment dispute, or more than 3 returns by the same customer in the last 90 days is handed to a person and the software makes no decision at all.
  - from ivy answered "What are all the numbered rules (R1 through R11) in the returns policy, and what topic does each cover?"
- **R16** (client's R11): More than 3 returns by the same customer in the last 90 days goes to a person as part of R11, using the help desk's customer-returns lookup for the count.
  - from tomas answered "What does the policy say about repeated returns by the same customer — the return limit?"

## Behaviours this issue delivers
- Timing classifies day 30 as day_0_30, day 31 as day_31_60, day 60 as day_31_60 and day 61 as after_60.
- A covered defect overrides final sale, wear and timing: stock 1 and no decline gives replacement; stock 0 or an explicit decline gives full refund (store credit for a gift); a defect past the anniversary hands off.
- Final-sale non-defective items are refused under R4 even on day 30; after day 60 non-defective items are refused under R2; a covered defect overrides both.
- A day 0..30 unused non-final-sale item gives a refund to the original method (credit only for a gift); a day 31..60 item gives no immediate refund, only an offer of credit or exchange, and a chosen option becomes that remedy.
- Used or worn non-defective items are handed off with no refund, and a gift late-return offer excludes exchange.
- Handoff triage returns a reason for safety, legal threat, open dispute, or returnsIn90 > 3, and no reason at exactly 3.

## Tests to carry
- **timing_boundaries**: given Delivery dates at day 0, 30, 31, 60, 61; when timingFor runs; then day 0..30 is day_0_30, days 31..60 are day_31_60, and day 61 is after_60
- **defect_precedence_and_replacement_choice**: given A covered defect on a final-sale worn item with stock 1, then stock 0, then an explicit decline; when assessTarget runs; then the first returns replacement under R3, the next two return refund/credit under R3, and a non-gift refund uses channel refund
- **defect_outside_warranty_and_used_non_defective_hand_off**: given A defect one day past its anniversary, and a non-defective item the customer says they wore; when assessTarget runs; then both return handoff and neither returns a refund
- **final_sale_and_after_window_refusals**: given A non-defective final-sale item on day 30 and day 31, and a non-defective non-final-sale item on day 60 and day 61; when assessTarget runs; then final sale is refused under R4 on both days; day 60 gives late_offer under R2; day 61 is refused under R2
- **ordinary_refund_late_offer_and_gift_rules**: given Day 30 unused, day 31 unused, and the same cases marked gift; when assessTarget runs; then day 30 gives refund or credit for a gift; day 31 gives an offer of both credit and exchange, but only credit for a gift; no cash or alternate-card channel exists
- **handoff_reasons_and_returns_boundary**: given returnsIn90 of 3 then 4, plus safety true, legal true and openDispute true separately; when handoffReasons runs; then 3 returns yields no reason, 4 returns yields a reason, and each of safety, legal and dispute yields a reason

## Files
- src/policy.ts
- test/policy.test.ts
