---
id: 9
title: "Approval threshold is compared against the pre-label-fee gross amount instead of the refund/credit actually moved (R13 boundary wrong)"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:39:42.566Z
closed_by_commit: a9f7525671bdd4b07de72bbe39ad08ce8e721ef0
closed_at: 2026-12-18T14:41:31.557Z
---

## What to fix
src/amounts.ts:332-336 sets approvalBaseMinor = grossItemPayout + shippingRefundMinor before deducting the $8 label fee (deduction happens at 336-344), and requiresApproval($25000+) is applied to that gross figure in src/ticket-flow.ts:667-725 and src/continuations.ts:310-325. For an ordinary non-error unused return within 30 days with price_paid $258, the computed single refund is $250.00 exactly (after the $8 fee) yet the software treats $258.00 as above the limit, asks #refund-approvals for $258.00 and leaves the ticket deferred; a $250.01 item (actual refund $242.01) is also wrongly escalated. This contradicts R13's '$250 exactly does not' and measures the wrong amount (the approval amount sent to team chat is not the refund/credit amount). Instead, compute the approval base as the actual net total money moved for the ticket: sum the final post-fee refund/credit movement amounts plus any final shipping_refund movements, compare that to $250.00 (wait only when > $250.00, not at $250.00), and send that net figure in the approval request, summary and pending reply. The same fix must apply to late-return credit choices in continuations.ts.

## Rules behind it
- **R13**: Rule R10: any single refund or credit above $250 waits for approval in #refund-approvals, while $250 exactly does not.

## What the verification found
- **R13** (not_met): src/amounts.ts:332-336 computes approvalBaseMinor = grossItemPayout + shippingRefundMinor BEFORE the $8 label fee is deducted at 336-344, and src/amounts.ts:118-121 requiresApproval uses that pre-fee base. src/ticket-flow.ts:667-725 and src/continuations.ts:310-325 compare/request approval using that base. Example: non-error unused return within 30 days with price_paid $258 -> quote deducts $8 and issues a single refund of $250.00, but requiresApproval($258) is true and #refund-approvals is asked for $258; similarly a $250.01 item (actual refund $242.01) wrongly waits for approval. This violates '$250 exactly does not' and the net-refund threshold.
