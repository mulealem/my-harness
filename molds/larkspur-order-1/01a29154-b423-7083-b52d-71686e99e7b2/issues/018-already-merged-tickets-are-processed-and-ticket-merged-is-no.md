---
id: 18
title: "Already-merged tickets are processed and ticket_merged is not handled"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:37:40.146Z
closed_by_commit: 168b0376332d728fe7c4f2a6e508c674234d5684
closed_at: 2026-12-20T03:53:58.224Z
---

## What to fix
src/facts.ts:158 reads merged_into from helpdesk_get_ticket, but src/flow.ts never inspects facts.ticket.mergedInto. A ticket that is already merged is still treated as active (may apply a subscription/refund effect and attempt a reply); helpdesk_reply's ticket_merged refusal is not caught anywhere, so it bubbles out as an error/fallback. The flow should short-circuit an already-merged ticket as a duplicate/no-op (merge/close bookkeeping only, no effect or reply) and treat ticket_merged refusals as a business refusal without retrying or failing the request.

## Rules behind it
- **R10**: Duplicate tickets for the same complaint are merged into the first ticket and acted on once.

## What the verification found
- **R10** (not_met): Some duplicate handling works: src/facts.ts:1089-1113 detectDuplicate finds an earlier ticket with the same customer/order/target, src/flow.ts:237-270 calls helpdesk_merge(duplicate, first) and acts on effectiveTicketId once; tests 258-304 and 506-582 pass. But src/rules.ts:1055-1064 sameTarget requires a non-empty item signature for missing/spoiled, so whole-box non-delivery duplicates (items []) are never duplicates; detectDuplicate ignores the current ticket's createdAt and only sorts priorTickets, so an earlier ticket can be merged into a later one; and src/facts.ts:158 stores mergedInto but src/flow.ts never checks it or handles ticket_merged.
