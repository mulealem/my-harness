---
id: 23
title: "Follow-up message during pending late-credit approval bypasses the stored offer and drops the 10% bonus"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-change-1
stage: verify
created_at: 2026-12-18T15:22:54.511Z
closed_by_commit: e90fb3aae9e99cb67b99086ef427b0b018488742
closed_at: 2026-12-18T15:31:40.697Z
---

## What to fix
src/ticket-flow.ts:390 only routes to continuePendingOffer when prior.state==='waiting_on_customer'. When a late-return credit above $150 is chosen, src/continuations.ts:325-388 saves state with_person while keeping pendingOffer and pendingApproval. A subsequent customer message on that ticket skips continuePendingOffer, re-reads facts with pendingOffer:true, gets lateChoice='credit', and src/ticket-flow.ts:822-836 quotes the credit through quoteReturn without lateCreditBonus. If the bonus-less credit is <=$150 it is issued immediately at the lower amount while the prior approval is still pending; if >$150 it reuses the cached approval key and overwrites the pending approval journal record with the bonus-less plan. The product should treat any ticket with a pendingOffer (including while awaiting approval) as an offer continuation, reuse the stored plan (with bonusMinor) or block new customer-driven decisions until the approval decision settles, and never re-quote a late-return credit without the 10% bonus.

## Rules behind it
- **R13**: Rule R10: any single refund or credit above $150 waits for approval in #refund-approvals, while $150 exactly does not.
- **R23**: Store credit for late returns gets a 10% bonus on the credit amount, after the label fee.

## What the verification found
- **R13** (not_met): Ordinary threshold correct: src/domain.ts:18-19 APPROVAL_THRESHOLD_MINOR=15000; src/amounts.ts:122-125 requiresApproval strictly >15000; src/amounts.ts:396-401 approvalBaseMinor sums net refund/credit/shipping_refund movements after label fee including late bonus; src/ticket-flow.ts:1040-1099 and src/continuations.ts:325-390 request approval in #refund-approvals before money/label; tests cover $150.00 vs $150.01. But (1) mixed defect ticket with one stock-0 refund line and one stock-1 replacement line: src/ticket-flow.ts:897-904 quotes only moneyTargets, executes that refund before replacement (src/effects.ts:939-945), then src/ticket-flow.ts:1138-1210 checks only fallbackQuote when replacement returns out_of_stock, omitting the refund already paid; two $100 lines + $10 shipping can pay $210 with each sub-quote <=$150 and no approval. (2) src/continuations.ts:469-521 builds an exchange plan with shipping_refund (buildExchangePlan at 107-152) and calls executePlan without requiresApproval, so a late Halden-error exchange with shipping_fee >$150 refunds shipping with no approval request.
- **R23** (not_met): Normal paths correct: src/amounts.ts:127-137 lateCreditBonusMinor rounds 10% half-up; src/amounts.ts:350-394 deducts label fee once before computing bonus on remaining credit base, preserving bonusMinor on movements; src/ticket-flow.ts:637-725 passes lateCreditBonus:true for late offers; src/continuations.ts:312-467 executes the stored plan and replies naming bonus; tests amounts.test.ts:346-417, continuations.test.ts:258-295/411-529 and ticket-flow.test.ts:681-775 cover $50->$46.20, free/fee cases, multi-line rounding and $150 boundaries. Gap: src/ticket-flow.ts:390 resumes pendingOffer only when prior.state==='waiting_on_customer'; after a late credit >$150 is sent for approval, src/continuations.ts:377-388 saves state with_person while retaining pendingOffer. A later customer message falls through to the generic path, readRequest sees pendingOffer and sets lateChoice='credit', and src/ticket-flow.ts:822-836 calls quoteReturn WITHOUT lateCreditBonus, issuing the credit without the 10% bonus and overwriting/colliding with the pending approval plan.
