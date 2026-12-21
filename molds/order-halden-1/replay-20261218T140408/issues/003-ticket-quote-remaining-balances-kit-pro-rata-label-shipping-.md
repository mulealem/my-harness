---
id: 3
title: "Ticket quote: remaining balances, kit pro-rata, label/shipping terms and $250 threshold"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: plan
created_at: 2026-12-18T14:08:49.423Z
closed_by_commit: 23bef19fd8886729d930a609998d4e5a5b0e2db8
closed_at: 2026-12-18T14:15:21.390Z
---

## What to build
Create `src/amounts.ts` over `domain.ts` with no I/O. Export `remainingMinor(line)` = max(0, `pricePaid` - `alreadyRefunded`), `prorataMinor(kitPriceMinor, partListPriceMinor, allPartsListTotalMinor)` using integer arithmetic and half-up rounding to the nearest cent, `isCustomerError(order, facts)` = `order.haldenError` OR any selected target being defective, damaged on arrival or wrong item (explicit policy categories count even when the order flag is false), `requiresApproval(amountMinor)` = strictly greater than 25000, and `quoteReturn({order, targets, facts, remedy: 'refund'|'credit'|'exchange'|'replacement'})`. A whole line yields one movement equal to its remaining paid amount. Selected kit parts are prorated and their amounts summed, then capped at the line's remaining balance, and emitted as one movement for that line (a whole kit is also one movement, never one call per part). `customerError` makes the label free and refunds the original shipping fee once when `shipping_refunded` is false (0 when already refunded or fee is 0); otherwise shipping is not refunded and the $8 label fee is charged once per ticket. Apply that fee once across the ticket's refundable item plus shipping movements in deterministic line order and then shipping, never making a movement negative; `labelFree` is false and `labelFeeMinor` is 800 even when no money is payable. For `replacement` and `exchange`, item money is 0; a defect replacement keeps the free label and shipping refund, while a late exchange has a non-free label and no shipping refund. A gift money remedy is always `credit` with no separate recipient change. `approvalBaseMinor` is the total item payout plus shipping refund before the label fee, and `requiresApproval` compares that ticket total (never a per-line amount); exchange with no money has base 0. Return `blocked` with no movements when a required amount is missing, negative, a kit part list total is 0, or a computed movement would exceed the remaining balance/shipping left.

## Rules behind it
- **R2** (client's R1): Prices include tax.
  - from ivy answered "What is the return window — how many days from delivery can a customer return an item, and is the last day included?"
- **R3** (client's R2): Rule R2: unused items returned on day 31 through day 60 get store credit or an exchange, not a refund.
  - from ivy answered "What does the policy say about returns that arrive after the 30-day window — late returns?"
- **R5** (client's R3): Rule R3: an item defective in normal use is covered for 1 year from delivery, whether worn or not.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R8** (client's R5): Rule R5: when the return is Halden Trail's error (wrong item, damaged on arrival, or defective), the return label is free and the original shipping fee is refunded.
  - from tomas answered "When an item is refunded, is the shipping fee refunded too, and under what conditions?"
- **R9** (client's R5): Rule R5: otherwise the original shipping fee is not refunded and an $8 label fee is deducted once per return.
  - from tomas answered "When an item is refunded, is the shipping fee refunded too, and under what conditions?"
- **R11** (client's R8): Rule R8: a gift recipient gets store credit only.
  - from ivy answered "What does the policy say about gift orders?"
- **R13** (client's R10): Rule R10: any single refund or credit above $250 waits for approval in #refund-approvals, while $250 exactly does not.
  - from tomas answered "What is the refund approval limit, and what happens exactly at the limit and just above it?"
- **R17** (client's R12): Rule R12: a returned kit part is refunded at the kit price times the part's list price divided by the sum of the kit's list prices.
  - from ivy answered "What does the policy say about kits — how is a returned kit or kit part handled?"

## Behaviours this issue delivers
- A line refund is capped at max(0, pricePaid - alreadyRefunded); a whole kit or multiple selected parts produce a single movement for that line.
- A returned kit part is refunded at kit price x part list price / sum of the kit's list prices, rounded half-up to cents and then capped by the line's remaining balance: 5000 cents x 1000 / 3000 gives 1667 cents.
- With no customer error, shipping is not refunded and the 800-cent label fee is deducted exactly once per ticket no matter how many lines or parts are returned; negative movements are never produced.
- With a customer error (halden_error true OR defect/damage/wrong item stated), the label is free (fee 0) and the original shipping fee is refunded once only if shipping_refunded is false; an already-refunded or zero shipping fee yields 0.
- Approval is required only when the ticket's total payout before the label fee is strictly above 25000 cents: 24999 and 25000 do not require approval, 25001 does, and multi-line or shipping amounts are summed before comparison.
- Replacement and exchange quotes contain no item refund or credit; a defect replacement still gets the free label and shipping refund, while exchange has a non-free label and no shipping refund; invalid or over-limit quotes return blocked with no movements.

## Tests to carry
- **remaining_balance_and_kit_proration**: given A line paid 5000 cents with kit parts listed at 1000 and 3000 cents, plus already-refunded variants; when prorataMinor, remainingMinor and quoteReturn run for one part and for the whole kit; then the 1000-cent part yields 1667 cents; the whole kit yields one 5000-cent movement; already_refunded 2000 caps at 3000 and already_refunded 6000 caps at 0
- **label_fee_once_across_two_lines**: given Two non-error lines paid 3000 and 4000 cents and shipping 1000 cents; when quoteReturn runs; then shipping refund is 0, the label is non-free with fee 800, there is one movement per line, and their sum is 6200 cents (fee applied once)
- **customer_error_frees_label_and_refunds_shipping**: given halden_error true with shipping 1000, halden_error false with a stated defect, and shipping_refunded true; when isCustomerError and quoteReturn run; then the first two are customer errors with labelFree true, fee 0 and shipping refund 1000 (once); the already-shipped-refunded case refunds 0 shipping
- **approval_threshold_edges_and_ticket_total**: given Ticket bases of 24999, 25000, 25001, and two lines 15000 + 10000 plus shipping 1 cent; when requiresApproval and quoteReturn run; then 24999 and 25000 are not approval-required, 25001 is, 15000+10000 alone is not, and adding the 1-cent shipping refund makes the ticket require approval
- **replacement_and_exchange_have_no_item_money**: given A defect replacement and a late exchange; when quoteReturn runs; then item payout is 0 for both; replacement has free label plus shipping refund, exchange has non-free label and no shipping refund
- **invalid_or_over_limit_quote_blocks_all_movements**: given A target over its remaining balance, a missing price, or a kit whose part list total is 0; when quoteReturn runs; then the quote is blocked and contains no movements

## Files
- src/amounts.ts
- test/amounts.test.ts
