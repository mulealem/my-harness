---
id: 22
title: "Late-return exchange continuation skips approval for a shipping refund above $150"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-change-1
stage: verify
created_at: 2026-12-18T15:22:54.492Z
closed_by_commit: b89ff56fd0e4f262501dfd358897cb17a52d29c1
closed_at: 2026-12-18T15:27:39.185Z
---

## What to fix
In src/continuations.ts:469-521 the exchange-choice branch builds exchangePlan (buildExchangePlan at 107-152 includes a shipping_refund movement and sets approvalAmountMinor) and calls effects.executePlan without any requiresApproval check. For a late Halden-error return whose pendingOffer.shippingRefundMinor exceeds $150 (e.g. shipping_fee $200), choosing exchange issues a payments_refund of $200 without requesting approval in #refund-approvals. The branch should compute the plan's net refund/credit/shipping total and route any amount strictly above $150 through the approval flow before executing the exchange or shipping refund.

## Rules behind it
- **R13**: Rule R10: any single refund or credit above $150 waits for approval in #refund-approvals, while $150 exactly does not.

## What the verification found
- **R13** (not_met): Ordinary threshold correct: src/domain.ts:18-19 APPROVAL_THRESHOLD_MINOR=15000; src/amounts.ts:122-125 requiresApproval strictly >15000; src/amounts.ts:396-401 approvalBaseMinor sums net refund/credit/shipping_refund movements after label fee including late bonus; src/ticket-flow.ts:1040-1099 and src/continuations.ts:325-390 request approval in #refund-approvals before money/label; tests cover $150.00 vs $150.01. But (1) mixed defect ticket with one stock-0 refund line and one stock-1 replacement line: src/ticket-flow.ts:897-904 quotes only moneyTargets, executes that refund before replacement (src/effects.ts:939-945), then src/ticket-flow.ts:1138-1210 checks only fallbackQuote when replacement returns out_of_stock, omitting the refund already paid; two $100 lines + $10 shipping can pay $210 with each sub-quote <=$150 and no approval. (2) src/continuations.ts:469-521 builds an exchange plan with shipping_refund (buildExchangePlan at 107-152) and calls executePlan without requiresApproval, so a late Halden-error exchange with shipping_fee >$150 refunds shipping with no approval request.
