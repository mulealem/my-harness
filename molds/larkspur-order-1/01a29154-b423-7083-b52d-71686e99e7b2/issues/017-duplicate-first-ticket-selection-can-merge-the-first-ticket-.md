---
id: 17
title: "Duplicate first-ticket selection can merge the first ticket into the second"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:37:40.097Z
closed_by_commit: 2defaef155c130088ddde72cd9b76adb3e94091c
closed_at: 2026-12-20T03:53:07.685Z
---

## What to fix
src/facts.ts:1089-1113 detectDuplicate sorts only ticket.priorTickets and picks the earliest among them; it never compares the current ticket's createdAt against those prior tickets. If both duplicate tickets are already visible to helpdesk_search when the earlier ticket is delivered (or the current record lacks a timestamp), the earlier ticket is treated as the duplicate and merged into the later ticket, the reverse of 'merge the second into the first'. Include the current ticket in chronological ordering and always merge the later ticket into the earliest ticket for the same complaint.

## Rules behind it
- **R10**: Duplicate tickets for the same complaint are merged into the first ticket and acted on once.

## What the verification found
- **R10** (not_met): Some duplicate handling works: src/facts.ts:1089-1113 detectDuplicate finds an earlier ticket with the same customer/order/target, src/flow.ts:237-270 calls helpdesk_merge(duplicate, first) and acts on effectiveTicketId once; tests 258-304 and 506-582 pass. But src/rules.ts:1055-1064 sameTarget requires a non-empty item signature for missing/spoiled, so whole-box non-delivery duplicates (items []) are never duplicates; detectDuplicate ignores the current ticket's createdAt and only sorts priorTickets, so an earlier ticket can be merged into a later one; and src/facts.ts:158 stores mergedInto but src/flow.ts never checks it or handles ticket_merged.
