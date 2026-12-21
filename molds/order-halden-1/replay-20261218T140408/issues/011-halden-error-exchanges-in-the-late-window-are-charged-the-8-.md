---
id: 11
title: "Halden-error exchanges in the late window are charged the $8 label fee and get no shipping refund; late credit reply misstates the fee"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:39:42.854Z
closed_by_commit: 5ee3ea294f39c3e5f8659ebd2d134bb1cea38ae9
closed_at: 2026-12-18T14:47:22.757Z
---

## What to fix
src/continuations.ts:107-140 buildExchangePlan hardcodes the label movement free:false (lines 118-121) and exchangeReply label fee $8 with no shipping refund, and src/amounts.ts:277 explicitly forces customerError=false for any exchange. For a day 31-60 return caused by Halden Trail's error (order.halden_error true, wrong item, or damaged on arrival), choosing exchange therefore charges the $8 label fee and never refunds the original shipping fee, contrary to R8/R5 ('when the return is Halden Trail's error ... the return label is free and the original shipping fee is refunded'). In addition, when a Halden-error late return chooses store credit, src/continuations.ts:403-409 hardcodes shippingRefundMinor:0, labelFree:false and labelFeeMinor:800 in the final reply even when the executed stored plan had a free label and a shipping refund, so the customer is told an $8 fee was deducted when it was not. Derive labelFree/shipping refund for exchange and the final credit/exchange reply from the original quote/order (isCustomerError over order.haldenError and wrong-item/damaged facts), using the plan's computed shippingRefundMinor and labelFree/labelFeeMinor.

## Rules behind it
- **R3**: Rule R2: unused items returned on day 31 through day 60 get store credit or an exchange, not a refund.
- **R8**: Rule R5: when the return is Halden Trail's error (wrong item, damaged on arrival, or defective), the return label is free and the original shipping fee is refunded.

## What the verification found
- **R3** (met): src/policy.ts:178-213 day_31_60 produces late_offer with options credit/exchange (credit only for gifts), and chosen credit/exchange outcomes; src/ticket-flow.ts:542-606 persists the offer, replies with the exact credit amount, sets waiting_on_customer and moves no money/label; src/continuations.ts:300-438 issues payments_credit on credit choice and 440-507 issues payments_exchange on exchange choice.
- **R8** (met): src/amounts.ts:101-116 isCustomerError is true for order.haldenError OR stated defect/damagedOnArrival/wrongItem (including aliases and nested target facts); src/amounts.ts:276-330 sets labelFree=customerError, refunds shippingFee once when customerError and not already refunded; src/policy.ts:126,132-148 marks defect/damaged/wrong as customerError; tests test/amounts.test.ts:200-259 verify flag and stated categories.
