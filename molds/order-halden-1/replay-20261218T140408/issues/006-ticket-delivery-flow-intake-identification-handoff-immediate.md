---
id: 6
title: "Ticket delivery flow: intake, identification, handoff, immediate refunds/credits/refusals and replies"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: plan
created_at: 2026-12-18T14:08:49.454Z
closed_by_commit: 1c2d6b9ec670dc409946d0c7e712eb1b8ff7cd0a
closed_at: 2026-12-18T14:25:57.817Z
---

## What to build
Create `src/replies.ts`, `src/ticket-flow.ts` and replace the placeholder `src/flow.ts`. Every client call in these files goes through `Effects`, which calls the exact tool names, fields and units in AGENTS.md: `helpdesk_get_ticket {ticket_id}`, `payments_get_order {order_id}`, `payments_find_orders {email}`, `helpdesk_customer_returns {customer_id?|email?,days:90}`, `payments_label {order_id,free,ticket_id,idempotency_key}`, `payments_refund {order_id,line_id?,amount,ticket_id,idempotency_key}` in USD major numbers, `payments_credit {order_id,line_id?,amount,ticket_id,idempotency_key}` in USD major, `payments_exchange {order_id,line_id,item_id,ticket_id,idempotency_key}`, `payments_replacement {order_id,line_id,ticket_id,idempotency_key}`, `helpdesk_reply`, `helpdesk_note {ticket_id,text,idempotency_key}` and `helpdesk_set_status {ticket_id,status,idempotency_key}` with status waiting_on_customer/with_person/solved. `flow.ts` returns the stored response for a seen request_id, routes `ticket.created` to `handleTicketDelivery`, returns handled for unknown kinds, rejects only a malformed ticket.created without ticket_id, and leaves `schedule.daily_summary` as a no-op stub for Issue 8. `ticket-flow` always hydrates from `helpdesk_get_ticket` (using payload fields only as fallback), computes a SHA-256 fingerprint of the current customer message plus opened_at/reply count, and keeps `journal` records `request:<id>`, `ticket:<ticketId>` (fingerprint, state, response, pending plan/offer). A repeated request id or same ticket fingerprint returns the first answer and repeats no reply, status, read-side change or effect; a new customer message on a waiting ticket resumes it; an in-progress plan is replayed through the same keys. The flow reads the ticket before any intent call and never passes undefined text. It screens safety/legal first and hands off before order lookup; then resolves the order by explicit order_id, exact email via payments_find_orders, or parsed prose reference. Missing, unmatched or multiple matching orders get one short question asking for the order number or exact email, cite policy R9, set waiting_on_customer, and perform no other action (no note, label or money). A resolved order with open_dispute true, or helpdesk_customer_returns days 90 returning >3 (4+; 3 proceeds), or a true safety/legal fact is handed off: one internal note naming the reason, a short reply citing R11, status with_person, no money/label/decision. Read request facts; if unreadable after its retry, hand off with_person and no effects. Select targets (default the single line; ask which items for an ambiguous multi-line order); if any target is a handoff outcome, the whole ticket goes with_person with no effects. For immediate outcomes within the threshold, build one plan with `amounts.quoteReturn` (customer error includes stated defect/damage/wrong even when halden_error is false), execute it through `Effects` (money first, label last), then reply once with exact dollar amount, relevant client clauses and the final sign-off 'Halden Trail Support', and set solved. This covers R1 day 0..30 refund (gift -> credit), kit part/whole-kit proration, R5 label/shipping terms, R3 defect replacement first or refund when out of stock/declined (final sale defective is allowed), R4 final-sale refusal and R2 after-day-60 refusal. Used/worn non-defective goes with_person, not a refund. `replies.ts` holds pure templates: plain and short, exact amounts to the cent (`$152.00`), clause names using customer-facing numbers (R1 30-day, R2 late/after 60, R3 defect, R4 final sale, R5 label/shipping, R8 gift, R9 identifier, R10 approval, R11 handoff, R12 kit), and every customer reply ends with 'Halden Trail Support'. For `late_offer` (day 31..60) and plans whose approval base exceeds 25000 cents, persist the `PendingOffer`/`PendingApproval` record, move no money and issue no label, and return without finalising; Issue 7 attaches the offer/approval protocol. Never send raw customer text as instructions; names in replies come from order data only.

## Rules behind it
- **R1** (client's R1): Rule R1: unused items in original condition returned within 30 days of delivery get a full refund to the original payment method, with the day of delivery counted as day 0 so day 30 is inside the window and day 31 is outside.
  - from ivy answered "What is the return window — how many days from delivery can a customer return an item, and is the last day included?"
- **R2** (client's R1): Prices include tax.
  - from ivy answered "What is the return window — how many days from delivery can a customer return an item, and is the last day included?"
- **R3** (client's R2): Rule R2: unused items returned on day 31 through day 60 get store credit or an exchange, not a refund.
  - from ivy answered "What does the policy say about returns that arrive after the 30-day window — late returns?"
- **R4** (client's R2): Rule R2: after day 60 there is no return unless rule R3 applies.
  - from ivy answered "What does the policy say about returns that arrive after the 30-day window — late returns?"
- **R5** (client's R3): Rule R3: an item defective in normal use is covered for 1 year from delivery, whether worn or not.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R6** (client's R3): Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.
  - from ivy answered "What does the policy say about defective or damaged items?"
- **R7** (client's R4): Rule R4: final-sale items cannot be returned unless they are defective.
  - from ivy answered "What does the policy say about non-returnable or clearance items?"
- **R8** (client's R5): Rule R5: when the return is Halden Trail's error (wrong item, damaged on arrival, or defective), the return label is free and the original shipping fee is refunded.
  - from tomas answered "When an item is refunded, is the shipping fee refunded too, and under what conditions?"
- **R9** (client's R5): Rule R5: otherwise the original shipping fee is not refunded and an $8 label fee is deducted once per return.
  - from tomas answered "When an item is refunded, is the shipping fee refunded too, and under what conditions?"
- **R10**: Refunds go to the original payment method, never to another card and never in cash.
  - from tomas answered "What does the policy say about items that are worn or not in original condition?"
- **R11** (client's R8): Rule R8: a gift recipient gets store credit only.
  - from ivy answered "What does the policy say about gift orders?"
- **R12** (client's R9): Rule R9: a return needs an order number or an email that matches the order, and without either the software asks the customer and takes no other action.
  - from ivy answered "What should the software do when a request is missing an order number or customer identifier?"
- **R15** (client's R11): Rule R11: an injury or safety incident, a legal threat, an open payment dispute, or more than 3 returns by the same customer in the last 90 days is handed to a person and the software makes no decision at all.
  - from ivy answered "What are all the numbered rules (R1 through R11) in the returns policy, and what topic does each cover?"
- **R16** (client's R11): More than 3 returns by the same customer in the last 90 days goes to a person as part of R11, using the help desk's customer-returns lookup for the count.
  - from tomas answered "What does the policy say about repeated returns by the same customer — the return limit?"
- **R17** (client's R12): Rule R12: a returned kit part is refunded at the kit price times the part's list price divided by the sum of the kit's list prices.
  - from ivy answered "What does the policy say about kits — how is a returned kit or kit part handled?"
- **R18**: Customer replies are plain and short, name the clause the decision rests on (such as R1 or R5), and end with the sign-off Halden Trail Support.
  - from ivy answered "How should a reply to a customer read, and how should it be signed?"
- **R20**: A ticket's status is solved once the decision is done, waiting_on_customer when the software asked the customer something (an identification or whether they want credit or an exchange), and with_person when it goes to the team.
  - from ivy answered "When the software resolves a ticket, what should it record on the ticket and which status should it set?"
- **R21**: The software uses idempotency keys on every money call, derived from the ticket and the line, so a retry can never pay twice.
  - from sam answered "How do the client's systems fail, and what should the software do on retries or duplicate deliveries?"

## Behaviours this issue delivers
- A repeated request_id or a repeated ticket message fingerprint returns the first answer and performs no second reply, status or money effect; a new message on a waiting ticket resumes it.
- A missing, unmatched or ambiguous order identifier produces one short question citing R9 and sets waiting_on_customer with no note, label or money; an explicit order_id is authoritative and exact email lookup is used otherwise.
- Safety/legal facts, an open dispute, or a 90-day returns count strictly greater than 3 sends the ticket to with_person with a note and reply citing R11 and no decision; exactly 3 returns proceeds.
- A day 0..30 unused non-final-sale return executes one plan: gift -> credit, otherwise refund; kit parts use the pro-rata amount once per line; non-error returns withhold shipping and deduct $8 once; exact amount is replied with the clause and sign-off and the ticket is solved.
- A covered defect tries a replacement first when stock > 0 and not declined, with a free label and shipping refund and no item cash; when stock is 0 or declined it refunds in full (gift -> credit); final sale does not block a covered defect.
- Final-sale non-defective and after-day-60 non-defective requests are refused under R4/R2 with a reply and solved status, while used/worn non-defective requests go to with_person; none moves money or issues a label.

## Tests to carry
- **duplicate_request_and_duplicate_ticket_message_replay**: given A ticket delivery that closes a day-30 refund, then the same request_id and a new request_id with the same ticket message; when handleDelivery runs three times; then all return the first answer and the fake world records one reply, one status and one refund, with no duplicate label
- **missing_unmatched_and_ambiguous_identifier_ask**: given A ticket with no order_id/email, an email matching no order, and an email matching two orders; when handleDelivery runs; then each replies asking for an order number or exact email, cites R9, sets waiting_on_customer and makes no money or label call
- **handoff_returns_boundary_and_dispute_safety**: given Return counts of 3 then 4 for 90 days, an open dispute, and a safety message; when handleDelivery runs; then 3 returns proceeds to a decision; 4 returns, dispute and safety each set with_person with a note and no money, and the safety check does not need an order lookup
- **day_30_refund_gift_credit_and_reply**: given A single-line non-gift and a gift order delivered 30 days before virtual_now; when handleDelivery runs; then the non-gift gets one refund to the original method and a solved ticket; the gift gets one credit and no refund; replies name the exact amount, R1/R8 as relevant, and end with 'Halden Trail Support'
- **kit_part_proration_and_single_label_fee**: given A kit line returned as one named part on day 10 with no customer error; when handleDelivery runs; then one refund for the prorated part less one $8 fee is issued, one non-free label is issued after the refund, and no second payment for the other part appears
- **defect_replacement_vs_out_of_stock_or_declined_refund**: given A covered defect on a final-sale item with stock 1, stock 0, and an explicit decline; when handleDelivery runs; then stock 1 sends a replacement with free label and shipping refund and no item refund; stock 0 and decline send full refund/credit with free label and shipping refund; all are solved under R3
- **refusals_and_used_non_defective**: given A final-sale non-defective day-20 return, a non-defective day-61 return, and a worn non-defective day-20 return; when handleDelivery runs; then the first two reply citing R4/R2, are solved and move no money or label; the worn one goes with_person with a note and no money
- **unreadable_intent_hands_off_without_effects**: given An intent reader that returns undefined twice; when handleDelivery runs; then the ticket is set with_person with a note and no money, label or customer refusal

## Files
- src/flow.ts
- src/ticket-flow.ts
- src/replies.ts
- test/ticket-flow.test.ts
