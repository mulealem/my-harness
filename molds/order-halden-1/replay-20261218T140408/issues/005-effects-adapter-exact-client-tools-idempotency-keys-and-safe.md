---
id: 5
title: "Effects adapter: exact client tools, idempotency keys and safe ordering"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: plan
created_at: 2026-12-18T14:08:49.441Z
closed_by_commit: 83e96504340be0573e1e76e539074b0703444e6b
closed_at: 2026-12-18T14:21:40.535Z
---

## What to build
Create `src/effects.ts`. Export `ToolCaller {call<T>(name,args):Promise<T>}` (satisfied by `World`), `EffectResult<T> = {ok:true; value:T}|{ok:false; code:string; message:string}`, `keyFor(ticketId, action, lineId?, stage?)` and class `Effects`. Read methods call the world with exactly: `helpdesk_get_ticket {ticket_id}`, `payments_get_order {order_id}`, `payments_find_orders {order_id? no—only email}`, and `helpdesk_customer_returns {customer_id? or email?, days:90}` (send only the identifier supplied). Every write is wrapped in `once(journal, key, ...)` and calls only the fields in AGENTS.md: `helpdesk_reply {ticket_id,text,idempotency_key}`, `helpdesk_note {ticket_id,text,idempotency_key}`, `helpdesk_set_status {ticket_id,status,idempotency_key}` with status open/waiting_on_customer/with_person/solved, `payments_label {order_id,free,ticket_id,idempotency_key}`, `payments_refund {order_id,line_id?,amount,ticket_id,idempotency_key}`, `payments_credit {order_id,line_id?,amount,recipient_customer_id?,ticket_id,idempotency_key}`, `payments_exchange {order_id,line_id,item_id,ticket_id,idempotency_key}`, `payments_replacement {order_id,line_id,ticket_id,idempotency_key}`, `teamchat_request_approval {channel,subject,amount,summary,ticket_id,idempotency_key}`, and `teamchat_post {channel,text,idempotency_key}`. Omit optional fields when absent; in particular a shipping refund omits `line_id`. Money arguments are US-dollar major numbers via `toMajor` (25000 cents -> 250, 800 -> 8, 1667 -> 16.67), not cents. Keys are deterministic from ticket and line/action, for example `ht:T-1:refund:L-2`, `ht:T-1:refund:shipping`, `ht:T-1:label`, `ht:T-1:credit:L-2`, `ht:T-1:exchange:L-2`, `ht:T-1:approval:<planId>`, `ht:T-1:reply:<stage>`, `ht:T-1:status:<status>:<stage>`. Before any money/label call the caller passes a freshly read order/quote and `executePlan` verifies every movement against remaining line balance and remaining shipping; on a mismatch it returns failure before any effect. Execution order is item refund/credit, shipping refund, replacement/exchange, then label last, so a refused or over-limit money call never leaves a label behind. Catch `WorldError` and return `{ok:false, code, message}`; a `payments_replacement` answer `{status:'out_of_stock'}` is a normal success value the flow can act on. For a gift credit pass `recipient_customer_id` only when a recipient customer id is known and differs from the order customer; otherwise omit it. Approval requests use the supplied channel (`#refund-approvals`) and `teamchat_post` any supplied channel unchanged.

## Rules behind it
- **R10**: Refunds go to the original payment method, never to another card and never in cash.
  - from tomas answered "What does the policy say about items that are worn or not in original condition?"
- **R14** (client's R10): Rule R10: the software asks for approval in the team chat and waits for the decision before any money moves.
  - from tomas answered "What is the refund approval limit, and what happens exactly at the limit and just above it?"
- **R16** (client's R11): More than 3 returns by the same customer in the last 90 days goes to a person as part of R11, using the help desk's customer-returns lookup for the count.
  - from tomas answered "What does the policy say about repeated returns by the same customer — the return limit?"
- **R20**: A ticket's status is solved once the decision is done, waiting_on_customer when the software asked the customer something (an identification or whether they want credit or an exchange), and with_person when it goes to the team.
  - from ivy answered "When the software resolves a ticket, what should it record on the ticket and which status should it set?"
- **R21**: The software uses idempotency keys on every money call, derived from the ticket and the line, so a retry can never pay twice.
  - from sam answered "How do the client's systems fail, and what should the software do on retries or duplicate deliveries?"
- **R22** (client's R10): Approval requests are sent to #refund-approvals in the team chat, and the software waits for the decision.
  - from sam answered "Which client tools should the software call to refund, issue credit, exchange, send a replacement, issue a label, and request approval?"

## Behaviours this issue delivers
- Reads call the exact tool names and fields, with `helpdesk_customer_returns` asking for 90 days and sending only the available identifier.
- Every write sends only documented fields; money is converted from internal cents to USD major numbers, optional fields are omitted when absent, and the shipping refund has no line_id.
- Every write has a deterministic ticket/action/line idempotency key and is wrapped in once(); a repeated call returns the stored result without a second world call.
- Quote and fresh order validation run before any effect, and execution orders money before replacement/exchange before the label, so a refused money call creates no label or later effect.
- A WorldError becomes an EffectResult failure with its code; replacement out_of_stock remains a successful result; unknown fields are never sent.
- Ticket replies, notes, status changes, approvals and team posts all carry idempotency keys and valid enum/channel values.

## Tests to carry
- **read_calls_use_exact_names_and_fields**: given A recording fake ToolCaller and a request for a ticket, order, email lookup and returns count; when Effects read methods run; then the calls are helpdesk_get_ticket/payments_get_order/payments_find_orders/helpdesk_customer_returns with exactly the documented fields and days 90
- **write_calls_use_exact_fields_and_dollar_units**: given A 250.01 refund, an 8.00 fee, a 16.67 credit, a shipping refund and a 250.00 approval; when Effects write methods run; then amounts sent are 250.01, 8, 16.67 and 250; the shipping refund omits line_id; every optional undefined field is absent; channels and statuses are unchanged
- **idempotency_keys_and_once_prevent_second_call**: given The same ticket/line refund and reply requested twice with the same key; when Effects methods run twice; then the first world call happens once, the second returns the stored result, and the key equals the deterministic ticket/action/line key
- **validation_and_order_put_label_last**: given A plan whose second line refund exceeds its remaining balance, and a valid plan with refund plus label; when executePlan runs; then the over-limit plan makes no calls at all; the valid plan calls refund before label
- **world_refusal_is_returned_and_replacement_oos_is_a_value**: given A fake that throws WorldError('exceeds_remaining') on refund and returns {status:'out_of_stock'} on replacement; when Effects executes each; then the refusal returns ok:false with code exceeds_remaining; the replacement returns ok:true with status out_of_stock
- **gift_recipient_and_all_ticket_actions_are_idempotent**: given A gift credit where the ticket customer differs from the order customer, then the same note/status/post twice; when Effects runs; then recipient_customer_id is the known recipient id once; the note, status and post each make one world call

## Files
- src/effects.ts
- test/effects.test.ts
