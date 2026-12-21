---
id: 16
title: "Whole-box non-delivery duplicate tickets are never merged"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:37:40.023Z
closed_by_commit: 81435cee9ed72621049e4e433b0f602b21998016
closed_at: 2026-12-20T03:50:26.440Z
---

## What to fix
src/rules.ts:1055-1064 sameTarget requires a non-empty item signature for missing/spoiled complaints (`a !== "" && a === b`). Whole-box failures have itemNames [] (src/facts.ts:960-978), so two identical 'whole box never arrived' tickets never compare equal and src/facts.ts:1089-1113 never flags the second as duplicate. Both are acted on independently (potentially two full-order refunds/approvals, and no merge into the first). The duplicate signature should include wholeBoxFailure/full-order identity so identical non-delivery complaints merge into the first and are acted on once.

## Rules behind it
- **R10**: Duplicate tickets for the same complaint are merged into the first ticket and acted on once.

## What the verification found
- **R10** (not_met): Some duplicate handling works: src/facts.ts:1089-1113 detectDuplicate finds an earlier ticket with the same customer/order/target, src/flow.ts:237-270 calls helpdesk_merge(duplicate, first) and acts on effectiveTicketId once; tests 258-304 and 506-582 pass. But src/rules.ts:1055-1064 sameTarget requires a non-empty item signature for missing/spoiled, so whole-box non-delivery duplicates (items []) are never duplicates; detectDuplicate ignores the current ticket's createdAt and only sorts priorTickets, so an earlier ticket can be merged into a later one; and src/facts.ts:158 stores mergedInto but src/flow.ts never checks it or handles ticket_merged.
