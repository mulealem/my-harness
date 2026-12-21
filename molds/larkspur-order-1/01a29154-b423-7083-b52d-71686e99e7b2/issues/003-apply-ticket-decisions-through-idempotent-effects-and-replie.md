---
id: 3
title: "Apply ticket decisions through idempotent effects and replies"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: plan
created_at: 2026-12-20T02:46:54.414Z
closed_by_commit: f0d0c52440b1e50a799409842d45ccd0487b5e87
closed_at: 2026-12-20T03:04:47.071Z
---

## What to build
Create `src/effects.ts`, `src/replies.ts` and `test/flow.test.ts`, and replace the placeholder in `src/flow.ts`. `effects.ts` is the only module that calls write tools. Call the client's tools with these exact names, fields and units, never extra fields: `helpdesk_merge {ticket_id, into_ticket_id, idempotency_key}` where ticket_id is the duplicate; `helpdesk_reply {ticket_id, text, idempotency_key}`; `helpdesk_set_status {ticket_id, status, idempotency_key}` with only open|pending|solved|closed; `orders_update_address {order_id, address, idempotency_key}`; `subscription_skip {subscription_id, week, idempotency_key}`; `subscription_pause {subscription_id, until_week, idempotency_key}`; `subscription_cancel {subscription_id, idempotency_key}`; `subscription_swap {subscription_id, meal, idempotency_key}`; `payments_refund {order_id, amount, reason, idempotency_key}` with amount an integer in minor units; `payments_issue_credit {order_id, amount, reason, idempotency_key}` with amount an integer in minor units; `teamchat_request_approval {channel, subject, amount, reason, idempotency_key}` with amount an integer in minor units (zero for a non-money change), subject the ticket id, and channel exactly `#accounts` or `#office-orders`; `teamchat_get_approval {approval_id}`; and `teamchat_post {channel, text, idempotency_key}`. Every write is wrapped in `once(journal, key, run)` and the same key is sent as `idempotency_key`; keys are deterministic from ticket id plus action, never random per attempt. A retry sends the same fields and key. Never call `payments_refund` above remaining; a tool refusal `exceeds_remaining` becomes a review hold, not a smaller retry. A `ticket_merged` reply error is never retried on the duplicate.

`flow.ts` first returns a stored response for a known request_id and stores a decision keyed by ticket id so a ticket delivered under a new request_id reuses its first decision and repeats no effect. It reads the ticket and prior tickets, merges an identified duplicate into the first ticket before any action, and acts and replies only on the first ticket. It loads facts, calls `decide`, and for Apply executes the plan. Timing uses the returned target: before cutoff skip uses the target delivery's ISO week, swap uses the next box, and address updates the target order found by searching the customer's orders for the next matching delivery day; if that next order does not exist, hold for customer care rather than changing the packed order. An after-cutoff cancel is stored as a queued plan, never passed to `subscription_cancel`, because the packed box must still go. After-cutoff pause/skip target the following week's label. A safe swap is the selected safe candidate from the rules. A refusal replies with the plain reason and makes no change. A photo request replies asking for a photo, sets the ticket pending and moves no money. A missing-item refund and a photo-backed spoiled credit use the exact computed meal amount; a ticket with a required refund stays pending until `refund.settled`. If any approval is required, request each requirement once, store the entire pending plan with the returned approval id(s), set the ticket pending and return status deferred; no subscription, address, refund or credit effect runs before all approvals are approved. Subscription skip/pause/cancel/swap need no approval except the office-order rule. Unresolved or unreadable facts set the ticket open and hand it to customer care with no money, subscription or reply claiming action; if there is an explicit wrong reference, ask for the correct reference. `replies.ts` exports `composeReply(outcome)` producing a short warm message that states exactly what was done or asked, never claims money has settled before settlement, and always ends with the exact sign-off `The Larkspur Pantry team`. Reply and solved status occur once when the action is complete or when a photo/refusal needs telling; pending status is used while awaiting a photo, approval or settlement. No reply is ever sent on a merged duplicate.

## Rules behind it
- **R1**: Tuesday boxes close at Sunday 18:00 Irish time, Thursday boxes at Tuesday 18:00, and Saturday boxes at Thursday 18:00.
  - from declan answered "What does the kitchen need from the box desk, including the weekly packing report — what should it contain and when should it be filed?"
- **R2**: A box change requested after the delivery day's packing cutoff applies to the following week.
  - from declan answered "What does the kitchen need from the box desk, including the weekly packing report — what should it contain and when should it be filed?"
- **R4**: Never swap a meal into one that contains an allergen the subscription declares.
  - from declan answered "How do customer allergens affect what the kitchen packs, and what should the desk do when a customer reports an allergen?"
- **R5**: If the only requested swap would contain a declared allergen, refuse the swap and tell the customer.
  - from declan answered "How do customer allergens affect what the kitchen packs, and what should the desk do when a customer reports an allergen?"
- **R6**: Refunds of €300.00 or more need Aoife's approval in #accounts before any money moves.
  - from aoife answered "What is the approval limit for refunds and credits, and who approves above it?"
- **R7**: Missing items are refunded to the card at the meal's price.
  - from aoife answered "For a final sale order, what refund or credit can the customer get?"
- **R8**: Spoiled items get store credit for the meal only when a photo is provided.
  - from aoife answered "For a final sale order, what refund or credit can the customer get?"
- **R9**: For a spoiled item without a photo, ask the customer for a photo and move no money.
  - from aoife answered "For a final sale order, what refund or credit can the customer get?"
- **R10**: Duplicate tickets for the same complaint are merged into the first ticket and acted on once.
  - from roisin answered "What should the desk do when a ticket is a duplicate of another ticket for the same request?"
- **R11**: Any refund or change on an office order (customer ids starting office-) needs Tomás's approval in #office-orders first.
  - from tomas answered "What do office customers' orders and tickets look like, and what requests do they send?"
- **R12**: Customer replies are short, warm and signed 'The Larkspur Pantry team'.
  - from roisin answered "What should a reply to a customer say and how should it be signed off?"

## Behaviours this issue delivers
- Every effect uses the named write tool with only its listed fields and integer minor-unit amounts inside `once`, and repeat request ids or repeated tickets return the first decision without another effect.
- Duplicates are merged into the earliest matching ticket before action; only that ticket is changed or replied to, and the merged duplicate is never replied to.
- A skip, pause, swap or address before the delivery cutoff targets the current box; at or after the cutoff skip and pause target the following week, swap uses the next box, address changes the next week's order only if it exists, and cancel is queued rather than cancelling the packed box.
- An unsafe swap is refused in a reply with no `subscription_swap` call; with a safe candidate exactly one swap is called for that meal, and missing/spoiled money is a meal-price card refund or photo-backed credit with no photo producing a photo request and no money.
- A card refund of 30000 minor or more requests `#accounts` and a refund, credit or change on an `office-` customer requests `#office-orders` (both when both apply); with any requirement the response is deferred and no plan effect runs before approval, while a 29999 non-office refund executes without approval.
- Customer replies are short, warm, describe only the action taken or requested and end exactly with 'The Larkspur Pantry team'; refunds are not described as settled before settlement, merged tickets get no reply, and unreadable requests get no action.

## Tests to carry
- **same-request-id-replays**: given a handled skip delivery; when the same request_id is delivered twice; then the first response is returned and subscription_skip was called once with the same idempotency key
- **duplicate-merged-and-acted-once**: given an earlier skip ticket and a new duplicate skip ticket for the same order; when the duplicate delivery is handled; then helpdesk_merge names the new ticket as duplicate and the earlier ticket as target, subscription_skip runs once and no reply is sent on the duplicate
- **tuesday-exact-cutoff**: given a Tuesday delivery and a skip request delivered at Sunday 18:00 Europe/Dublin; when the ticket is handled; then subscription_skip receives the following week's ISO label, not the current week
- **tuesday-one-second-before-cutoff**: given the same delivery at 17:59:59; when the ticket is handled; then subscription_skip receives the current delivery's week
- **after-cutoff-address-no-current-change**: given an address change after cutoff with no next-week order in orders_search; when handled; then no orders_update_address call is made and the ticket opens for customer care
- **after-cutoff-cancel-queued**: given a cancel request after the cutoff for the packed box; when handled; then subscription_cancel is not called and the pending plan is journaled for after the delivery ships
- **unsafe-swap-refused**: given a subscription declaring dairy and a request naming only a dairy meal; when handled; then subscription_swap is not called and the reply says the swap cannot be made because of the declared allergen, ending with the exact sign-off
- **safe-swap-applied**: given a dairy-free requested meal for the same subscription; when handled; then subscription_swap is called once with that meal and the ticket is replied to and solved
- **missing-refund-at-meal-price**: given one missing meal priced at 1250 minor and remaining 1250; when handled; then payments_refund is called with amount 1250, integer minor units, and the ticket waits pending for settlement without claiming the refund has settled
- **missing-amount-above-remaining**: given a computed 1251-minor refund with remaining 1250; when handled; then payments_refund is not called and the ticket is held for review
- **spoiled-needs-photo**: given a spoiled meal complaint with no photo; when handled; then the reply asks for a photo, no payment tool is called and the ticket is pending
- **spoiled-with-photo-credits**: given a spoiled meal priced at 1250 with a photo; when handled; then payments_issue_credit is called once with amount 1250 and no card refund is made
- **refund-29999-no-approval**: given a non-office missing-item card refund of 29999 minor; when handled; then no approval is requested and payments_refund is called
- **refund-30000-accounts-approval**: given a non-office card refund of 30000 minor; when handled; then teamchat_request_approval goes once to `#accounts` with amount 30000, the response is deferred, payments_refund is not called and the ticket is pending
- **refund-30001-accounts-approval**: given a non-office card refund of 30001 minor; when handled; then one `#accounts` request is made with amount 30001 and no money moves
- **office-change-needs-tomas**: given an office-4 address change below any refund threshold; when handled; then teamchat_request_approval goes to `#office-orders` with amount 0 and orders_update_address is not called
- **office-refund-30000-needs-both**: given an office-9 30000-minor missing-item refund; when handled; then one request goes to `#accounts` and one to `#office-orders`, no payment is made and the response is deferred
- **reply-signoff-and-length**: given any completed refusal, photo request or subscription change; when composeReply builds the text; then it ends with 'The Larkspur Pantry team', states only what was done or asked and is under 600 characters
- **unreadable-intent-no-effect**: given a ticket whose reader returns undefined twice; when handled; then no write tool is called, the ticket remains open for customer care and no claim of action is sent

## Files
- src/effects.ts
- src/replies.ts
- src/flow.ts
- test/flow.test.ts
