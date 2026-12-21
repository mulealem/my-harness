---
id: 7
title: "Duplicate merge direction depends on created_at that helpdesk_get_ticket does not document"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: verify
created_at: 2026-12-19T15:01:11.430Z
closed_by_commit: 0ce336f2d3c75dc1e9a8dbac372a6cce3291d2b4
closed_at: 2026-12-19T15:10:30.894Z
---

## What to fix
src/flow.ts:831-837 chooses the canonical (first) ticket by created_at ascending, falling back to the order of helpdesk_search results, and journal-known earlier tickets are appended after search results (src/flow.ts:773-779). helpdesk_get_ticket's documented fields do not include created_at, so without timestamps a newest-first search result makes the second ticket canonical: the first ticket is merged into the second (wrong direction) and, because the journal state is keyed by canonical ticket id (src/flow.ts:850), the already-solved guard may miss it and the request can be acted on twice. Prefer an existing journal ticket state/earliest known ticket as canonical (and check merged source tickets' stored state) rather than relying solely on an optional created_at or search ordering.

## Rules behind it
- **R9**: When a customer writes twice about the same box, merge the second ticket into the first and act once.

## What the verification found
- **R9** (met): src/flow.ts:771-848 gathers tickets for the order (helpdesk_search plus journal-known), excludes already-merged tickets, sorts candidates by created_at/search order and calls helpdesk_merge(laterId, canonicalId) for every duplicate after the first; src/flow.ts:702-704 and 850-863 return without further action when the canonical ticket is already done/solved/handoff/awaiting-approval, so the request is acted on once (effects also idempotent via once/memo keys). test duplicate_ticket_merges_into_first_and_acts_once passes for both arrival orders.
