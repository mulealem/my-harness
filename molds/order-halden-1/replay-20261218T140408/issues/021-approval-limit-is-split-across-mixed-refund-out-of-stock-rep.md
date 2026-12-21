---
id: 21
title: "Approval limit is split across mixed refund + out-of-stock replacement fallback"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-change-1
stage: verify
created_at: 2026-12-18T15:22:54.435Z
closed_by_commit: 414bd2148376296c1d98aae287e34541bed2371c
closed_at: 2026-12-18T15:26:51.922Z
---

## What to fix
In src/ticket-flow.ts:897-904, a mixed defect ticket with an immediate refund line (stock 0) and a replacement line (stock 1) builds the quote only over moneyTargets, so approval is checked on the refund line alone. src/effects.ts:939-945 executes refunds before replacements, paying the first line before the replacement result is known. If payments_replacement returns out_of_stock, src/ticket-flow.ts:1138-1210 computes fallbackQuote only for the out-of-stock line and calls requiresApproval(fallbackQuote.approvalBaseMinor) without adding the refund already executed. Two defective $100 lines with $10 shipping (one stock 0, one returning out_of_stock) pay $210 while each sub-quote is $110 and no #refund-approvals request is made; when the fallback itself exceeds $150, the approval amount still omits the already-paid refund. The product should evaluate the whole ticket/return total (all lines, already-moved and upcoming money, shipping, fees and bonuses) before moving money, e.g. attempt replacements first or carry prior executed movements into the fallback approval check and requested amount, and request approval when the combined total is >$150.

## Rules behind it
- **R13**: Rule R10: any single refund or credit above $150 waits for approval in #refund-approvals, while $150 exactly does not.

## What the verification found
- **R13** (not_met): Ordinary threshold correct: src/domain.ts:18-19 APPROVAL_THRESHOLD_MINOR=15000; src/amounts.ts:122-125 requiresApproval strictly >15000; src/amounts.ts:396-401 approvalBaseMinor sums net refund/credit/shipping_refund movements after label fee including late bonus; src/ticket-flow.ts:1040-1099 and src/continuations.ts:325-390 request approval in #refund-approvals before money/label; tests cover $150.00 vs $150.01. But (1) mixed defect ticket with one stock-0 refund line and one stock-1 replacement line: src/ticket-flow.ts:897-904 quotes only moneyTargets, executes that refund before replacement (src/effects.ts:939-945), then src/ticket-flow.ts:1138-1210 checks only fallbackQuote when replacement returns out_of_stock, omitting the refund already paid; two $100 lines + $10 shipping can pay $210 with each sub-quote <=$150 and no approval. (2) src/continuations.ts:469-521 builds an exchange plan with shipping_refund (buildExchangePlan at 107-152) and calls executePlan without requiresApproval, so a late Halden-error exchange with shipping_fee >$150 refunds shipping with no approval request.
