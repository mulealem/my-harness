---
id: 7
title: "Late-return choice, $250 approvals and signed webhook continuations"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: plan
created_at: 2026-12-18T14:08:49.476Z
closed_by_commit: b95819e06155af03aa0bcd8df15a4524a3568a04
closed_at: 2026-12-18T14:30:00.705Z
---

## What to build
Create `src/continuations.ts` and update `src/ticket-flow.ts` and `src/flow.ts`. All client calls still go through `Effects` using the exact tool names, fields and units in AGENTS.md: `teamchat_request_approval {channel,subject,amount,summary,ticket_id,idempotency_key}` with USD-major amount and channel '#refund-approvals', `payments_credit`, `payments_refund`, `payments_exchange`, `payments_label`, `helpdesk_reply`, `helpdesk_note` and `helpdesk_set_status`; send only their documented fields and omit optional ones that are absent. Late returns (timing day_31_60, non-defective) at first delivery: compute the credit quote (non-free label, $8 once, shipping withheld), reply with the exact credit amount and the exchange option (credit only for a gift), cite R2/R5/R8, set waiting_on_customer, and move no credit, exchange, refund or label. A later ticket.created for the same ticket_id with a new customer message is read with `readRequest(..., {pendingOffer:true})`; if no valid choice is readable, ask again and stay waiting. Choosing credit executes one credit for the stored net amount, issues one non-free label, never refunds shipping, then replies with the exact amount, sets solved, and repeats nothing on duplicate choice deliveries. Choosing exchange requires `item_id`: use a SKU/id explicitly supplied and matching the order (the facts reader provides it); if absent, ask which item and stay waiting with no effects. Otherwise issue one `payments_exchange` for the stored line and one non-free label, move no money, reply under R2/R5, and solve. If the chosen credit exceeds 25000 cents, route it through the approval flow below instead of issuing it. Approval: any immediate or chosen refund/credit plan whose ticket `approvalBaseMinor` is strictly greater than 25000 requests approval before any money or label; exactly 25000 executes normally. Store the full plan and keys in a `PendingApproval`, send one `teamchat_request_approval` with the ticket total as a USD number (250.01 -> 250.01), subject and summary naming the ticket/order and clauses, set with_person, reply briefly that the request needs team approval citing R10, and return `deferred`; duplicates of the delivery do not resend. `approval.decided` webhooks: look up the pending approval by `approval_id`; record the first decision by approval id so duplicate or conflicting deliveries do nothing. Approved: execute the persisted plan once in money-before-label order using the stored keys, reply with the result and clauses, set solved, mark done. Rejected: move no money and issue no label, add an internal note recording decision and approver, set/keep with_person, do not solve, and reply that the request was not approved and the team will follow up, citing R10 with the sign-off; duplicates do nothing. `refund.settled` webhooks are recorded once by refund/event id in the journal and never trigger a new money call; duplicates and unknown approval/refund ids are ignored safely. `flow.handleWebhook` dispatches these events and never throws to the HTTP layer; `handleDelivery` still returns the first stored response for replays.

## Rules behind it
- **R3** (client's R2): Rule R2: unused items returned on day 31 through day 60 get store credit or an exchange, not a refund.
  - from ivy answered "What does the policy say about returns that arrive after the 30-day window — late returns?"
- **R5** (client's R3): Rule R3: an item defective in normal use is covered for 1 year from delivery, whether worn or not.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R6** (client's R3): Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R8** (client's R5): Rule R5: when the return is Halden Trail's error (wrong item, damaged on arrival, or defective), the return label is free and the original shipping fee is refunded.
  - from tomas answered "When an item is refunded, is the shipping fee refunded too, and under what conditions?"
- **R9** (client's R5): Rule R5: otherwise the original shipping fee is not refunded and an $8 label fee is deducted once per return.
  - from tomas answered "When an item is refunded, is the shipping fee refunded too, and under what conditions?"
- **R10**: Refunds go to the original payment method, never to another card and never in cash.
  - from tomas answered "What does the policy say about items that are worn or not in original condition?"
- **R11** (client's R8): Rule R8: a gift recipient gets store credit only.
  - from ivy answered "What does the policy say about gift orders?"
- **R13** (client's R10): Rule R10: any single refund or credit above $250 waits for approval in #refund-approvals, while $250 exactly does not.
  - from tomas answered "What is the refund approval limit, and what happens exactly at the limit and just above it?"
- **R14** (client's R10): Rule R10: the software asks for approval in the team chat and waits for the decision before any money moves.
  - from tomas answered "What is the refund approval limit, and what happens exactly at the limit and just above it?"
- **R18**: Customer replies are plain and short, name the clause the decision rests on (such as R1 or R5), and end with the sign-off Halden Trail Support.
  - from ivy answered "How should a reply to a customer read, and how should it be signed?"
- **R20**: A ticket's status is solved once the decision is done, waiting_on_customer when the software asked the customer something (an identification or whether they want credit or an exchange), and with_person when it goes to the team.
  - from ivy answered "When the software resolves a ticket, what should it record on the ticket and which status should it set?"
- **R21**: The software uses idempotency keys on every money call, derived from the ticket and the line, so a retry can never pay twice.
  - from sam answered "How do the client's systems fail, and what should the software do on retries or duplicate deliveries?"
- **R22** (client's R10): Approval requests are sent to #refund-approvals in the team chat, and the software waits for the decision.
  - from sam answered "Which client tools should the software call to refund, issue credit, exchange, send a replacement, issue a label, and request approval?"

## Behaviours this issue delivers
- A day 31..60 non-defective return produces a waiting_on_customer offer naming the exact credit amount and exchange option, with no credit, exchange, refund or label before the customer chooses; gifts are offered credit only.
- A customer credit choice issues exactly one credit for the quoted net amount and one non-free label with no shipping refund, replies with the exact amount and clause, and solves; a duplicate choice or delivery repeats no effect.
- A customer exchange choice requires a matching item_id; without one the ticket stays waiting with no effects, and with one issues exactly one exchange plus non-free label, no money, then solves.
- A ticket payout base of 25000 cents proceeds without approval, while 25001 requests approval in #refund-approvals with the USD-major total before any money or label, sets with_person and returns deferred.
- An approved decision executes the stored plan once with the stored keys, replies and solves; a duplicate approval.decided webhook does nothing and moves no second payment.
- A rejected decision moves no money or label, notes the decision, keeps with_person and never solves; duplicate rejections and duplicate refund.settled webhooks are recorded once and cause no new effect.

## Tests to carry
- **late_offer_at_days_31_and_60_moves_nothing**: given Non-defective unused returns on day 31 and day 60, and a gift on day 31; when handleDelivery runs; then each sets waiting_on_customer, replies with the exact net credit (item less $8 once) and options (credit only for the gift), cites R2, and makes no credit, exchange, label or refund call
- **credit_choice_executes_once_and_duplicate_does_nothing**: given A pending late offer and a customer reply choosing credit, delivered twice with different request ids; when handleDelivery runs; then one credit for the quoted amount and one non-free label are issued, shipping is not refunded, the reply has the exact figure and sign-off, the ticket is solved once, and no second credit appears
- **exchange_choice_requires_and_uses_item_id**: given A pending late offer, first a reply choosing exchange with no item, then a reply naming a matching SKU; when handleDelivery runs; then the first asks which item and stays waiting with no effects; the second sends one exchange with that item_id and one non-free label, moves no money, replies under R2/R5 and solves
- **approval_threshold_and_request_fields**: given Plans with ticket payout bases 25000 and 25001 cents; when handleDelivery runs; then 25000 executes without an approval request; 25001 sends exactly one teamchat_request_approval to #refund-approvals with amount 250.01 in USD, sets with_person, moves no money or label, and returns deferred
- **approved_webhook_executes_persisted_plan_once**: given A pending 250.01 refund and one approval.decided approved webhook delivered twice under different ids; when handleWebhook runs; then one refund and one label are issued in that order, the reply cites R10 and the amount, the ticket is solved once, and the duplicate webhook makes no further call
- **rejected_webhook_and_duplicate_settlement_have_no_money_effect**: given A pending approval and a rejection webhook delivered twice, plus a refund.settled webhook delivered twice; when handleWebhook runs; then the rejection adds one note, keeps with_person, never solves, and issues no refund or label; refund.settled is recorded once and triggers no new payment

## Files
- src/continuations.ts
- src/ticket-flow.ts
- src/flow.ts
- test/continuations.test.ts
