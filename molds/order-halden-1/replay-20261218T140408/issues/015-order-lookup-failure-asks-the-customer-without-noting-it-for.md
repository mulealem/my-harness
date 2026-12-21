---
id: 15
title: "Order lookup failure asks the customer without noting it for a person"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:39:43.299Z
closed_by_commit: bcc5366463cc176277cf67082498da4dd6143e7b
closed_at: 2026-12-18T14:54:08.744Z
---

## What to fix
src/ticket-flow.ts:388-420 catches both payments_get_order and payments_find_orders errors and silently sets order undefined, then treats it identically to a missing identifier and only asks the customer (422-430). The binding mold default for 'Order lookup failure or missing order details' says: do not refund; ask the customer for an order number or matching email and leave waiting_on_customer, noting it for a person if the lookup itself fails. Distinguish a tool/lookup failure from a genuine no-match and add an internal helpdesk_note when the lookup itself errors.

## Rules behind it
- **R12**: Rule R9: a return needs an order number or an email that matches the order, and without either the software asks the customer and takes no other action.

## What the verification found
- **R12** (met): src/facts.ts:510-546 resolveReference uses explicit order_id/customer_email first and prose only when absent; src/ticket-flow.ts:380-430 resolves via payments_get_order then payments_find_orders; when no order resolves it replies askForIdentifierReply (R9) and sets waiting_on_customer with no note/money/label (src/replies.ts:30-34); tests test/ticket-flow.test.ts:298-359 cover missing, unmatched and ambiguous identifiers.
