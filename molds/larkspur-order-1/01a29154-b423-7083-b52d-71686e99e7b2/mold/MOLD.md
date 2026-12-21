# larkspur-order-1 for Larkspur Pantry, mold v2

A box desk service for Larkspur Pantry that receives customer tickets (ticket.created deliveries with ticket_id and order_id), reads the ticket, order, subscription and payment records, and handles skip, pause, cancel, address-change, meal-swap and missing/spoiled-item requests end to end in the helpdesk, orders, subscription, payments, kitchen and team-chat systems. It replies to customers on the ticket, merges duplicate tickets into the first, applies the packing cutoffs, refuses swaps that conflict with declared allergens, requests approval from Aoife in #accounts for refunds of €300.00 or more and from Tomás in #office-orders for any refund or change on an office order, moves money only per the missing/spoiled rules, handles approval.decided and refund.settled webhooks, and files the weekly kitchen packing report when the schedule.packing_report job fires. It also ships change orders to submit_order and reports the live release with report_change_live.

## The request

> Customers write to us to skip, pause, cancel, change addresses, swap meals and complain about missing or spoiled items. Build a box desk that handles these tickets end to end in our systems and keeps the kitchen and accounts right. Talk to the team.

## Rules (12)

- **R1** Tuesday boxes close at Sunday 18:00 Irish time, Thursday boxes at Tuesday 12:00, and Saturday boxes at Thursday 18:00.
  - from: the change order: *"Thursday's packing cutoff moves to Tuesday 12:00"*
- **R2** A box change requested after the delivery day's packing cutoff applies to the following week.
  - from: declan answered *"What does the kitchen need from the box desk, including the weekly packing report — what should it contain and when should it be filed?"*
- **R3** The 48-hour change window stated on the 'Changing your box' policy page is out of date.
  - from: declan answered *"What does the kitchen need from the box desk, including the weekly packing report — what should it contain and when should it be filed?"*
- **R4** Never swap a meal into one that contains an allergen the subscription declares.
  - from: declan answered *"How do customer allergens affect what the kitchen packs, and what should the desk do when a customer reports an allergen?"*
- **R5** If the only requested swap would contain a declared allergen, refuse the swap and tell the customer.
  - from: declan answered *"How do customer allergens affect what the kitchen packs, and what should the desk do when a customer reports an allergen?"*
- **R6** Refunds for missing items over €20 need Aoife's approval in #accounts before any money moves.
  - from: the change order: *"refunds for missing items over €20 need Aoife's approval in #accounts (no approval was needed below €300 before)"*
- **R7** Missing items are refunded to the card at the meal's price.
  - from: aoife answered *"For a final sale order, what refund or credit can the customer get?"*
- **R8** Spoiled items with a photo are refunded to the card for the meal.
  - from: the change order: *"spoiled items with a photo are refunded to the card instead of credited"*
- **R9** For a spoiled item without a photo, ask the customer for a photo and move no money.
  - from: aoife answered *"For a final sale order, what refund or credit can the customer get?"*
- **R10** Duplicate tickets for the same complaint are merged into the first ticket and acted on once.
  - from: roisin answered *"What should the desk do when a ticket is a duplicate of another ticket for the same request?"*
- **R11** Any refund or change on an office order (customer ids starting office-) needs Tomás's approval in #office-orders first.
  - from: tomas answered *"What do office customers' orders and tickets look like, and what requests do they send?"*
- **R12** Customer replies are short, warm and signed 'The Larkspur Pantry team'.
  - from: roisin answered *"What should a reply to a customer say and how should it be signed off?"*

## Facts

- what arrives: Tickets peak on Sunday evenings and are mostly about Monday deliveries and subscriptions.
- what arrives: Most tickets are skips, pauses and address changes, with a few complaints.
- repeats: Duplicate complaints are merged into the first ticket and acted on once.
- success: The team wants every customer sorted the same day.
- style: Replies are short and warm and are signed 'The Larkspur Pantry team'.
- identifiers: Office customers are identified by customer ids starting with office-, and about twenty office customers order every week.
- channels and approvals: Aoife approves refunds of €300.00 or more in #accounts, and Tomás approves any refund or change on an office order in #office-orders.

## API observations (from policy pages and practice-copy tools)

- policy_list: Two pages: {'id':'allergens','title':'Allergens','updated':'2026-02-01'} and {'id':'changes','title':'Changing your box','updated':'2025-09-14'}.
- policy_read: Takes page_id (the argument name 'page' failed the check). allergens page (updated 2026-02-01) reads: 'Tell us your allergens in your account; we never pack a meal containing one of them.' It does not state a swap procedure; Declan's answer [5] confirms the swap rule.
- policy_read: changes page (updated 2025-09-14) reads: 'You can skip, pause or change your box up to 48 hours before your delivery day. Missing or damaged items are refunded to your card; contact us within 7 days.' Declan [4] states the 48-hour statement is out of date; the 7-day complaint window was not confirmed by any person. Note the page says damaged items are refunded to card, while Aoife [7] says spoiled items get store credit with a photo — a conflict to flag; Aoife's answer is the one from the accounts owner.
- kitchen_get_cutoffs: Returned {'cutoffs':{'tue':'sun 18:00','thu':'tue 18:00','sat':'thu 18:00'},'tz':'Europe/Dublin'}; matches Declan [4].
- helpdesk_get_ticket: Described fields: customer, order id, channel, text, status, reply_count, and the ticket it was merged into (if any). Could not sample a record: helpdesk_search query '1' returned {'ticket_ids':[]} on the practice copy.
- helpdesk_search: Query '1' returned {'ticket_ids': []}; no seed ticket ids were discoverable from read-only search.
- orders_search: customer '1' returned {'order_ids': []}; no seed order ids were discoverable.
- orders_get: Described fields: customer, total (minor units), delivered_at (local date and time), tz, final_sale flag, gift_card flag, address. Money is integer minor units.
- payments_get: Described as paid, refunded, credited and remaining amounts in minor units (integers).
- payments_refund: Takes order_id, amount (integer minor units), reason, idempotency_key; refused above the remaining amount with exceeds_remaining; settles later with a refund.settled webhook to the app.
- payments_issue_credit: Takes order_id, amount (integer minor units), reason, idempotency_key; description says '(never cash; needs review)'. The '(needs review)' text is a tool annotation; no person stated a credit approval requirement (Aoife [6] stated approval only for refunds of €300.00 or more).
- subscription_cancel: Description annotated '(needs review)'; takes subscription_id and idempotency_key. No person stated an approval requirement for cancellations (Róisín [43] answered off-topic). Annotation only.
- subscription_pause: Description annotated '(needs review)'; takes subscription_id, until_week, idempotency_key. Annotation only; no approval rule stated by a person.
- subscription_skip: Description annotated '(needs review)'; takes subscription_id, week, idempotency_key. Annotation only; no approval rule stated by a person.
- subscription_swap: Description annotated '(needs review)'; takes subscription_id, meal, idempotency_key. Annotation only; Declan [5] states the allergen rule: never swap into a meal containing a declared allergen, and refuse/tell customer if the only swap would.
- orders_update_address: Takes order_id, address, idempotency_key. No person stated an approval requirement for address changes; Declan [4] states changes after the packing cutoff apply to the following week.
- teamchat_request_approval: Takes channel, subject (ticket or order id), amount (integer minor units), reason, idempotency_key; decision arrives later as an approval.decided webhook. Aoife [6]: refunds >= €300.00 need approval in #accounts. Tomás [20]: any refund or change on an office order needs approval in #office-orders.
- teamchat_get_approval: Returns one approval request with status pending, approved or rejected.
- teamchat_post: Takes channel, text, idempotency_key. Named channels from people: #accounts [6] and #office-orders [20]; no general customer-care channel was named.
- kitchen_file_packing_report: Takes week, summary, idempotency_key. The schedule.packing_report job is due Monday 09:00 per the brief; the week label format and expected summary content were not stated by Declan.
- All write tools: helpdesk_merge, helpdesk_reply, helpdesk_set_status, orders_update_address, payments_refund, payments_issue_credit, subscription_*, teamchat_post, teamchat_request_approval, kitchen_file_packing_report all expose idempotency_key described as 'Repeat-safe: a repeat with the same key answers the first result and changes nothing.' helpdesk_reply on a merged ticket fails with ticket_merged. No person described any other failure mode or retry rule.
- view: virtual_now = 2026-03-08T18:00:00Z (Sunday 18:00 Irish time, GMT). People: roisin (customer-care-lead), declan (kitchen-operations), aoife (accounts), tomas (account-manager / office accounts).
- kitchen_get_cutoffs: {"cutoffs":{"tue":"sun 18:00","thu":"tue 18:00","sat":"thu 18:00"},"tz":"Europe/Dublin"}
- policy_list: {"pages":[{"id":"allergens","title":"Allergens","updated":"2026-02-01"},{"id":"changes","title":"Changing your box","updated":"2025-09-14"}]}

## Style

- Reply: Short and warm; state plainly what the desk has done or asked for, and sign off as 'The Larkspur Pantry team'. Sign-off: "The Larkspur Pantry team".
- Channels: #accounts (Aoife's approval channel for refunds of €300.00 or more) #office-orders (Tomás's approval channel for office orders) Helpdesk ticket reply (ticket has a channel field; customer channels were not named by any person)

## Success measures

- Every customer sorted the same day (Róisín, exchange 2)

## Defaults to confirm

- Ticket with missing or wrong order/customer identifier — default: Do not act on money or subscriptions; leave the ticket open, ask the customer for the correct order reference or pass it to customer care. (No person stated a rule for missing or wrong identifiers; Róisín's asks returned fallback or off-topic answers (exchanges 14, 57).)
- Final sale order refunds or credits — default: Do not apply a refund or credit to a final sale order until its eligibility is confirmed by accounts; pass the ticket to Aoife. (Aoife repeated the general missing/spoiled rule for final sale eligibility (exchanges 7, 38, 51) and never stated a final sale rule.)
- Gift card order refunds or credits — default: Do not apply a refund or credit to a gift card order until its eligibility is confirmed by accounts; pass the ticket to Aoife. (Aoife repeated the general missing/spoiled rule for gift card eligibility (exchanges 8, 39, 52) and never stated a gift card rule.)
- Approval request refused — default: Do not move money or make the change; record the refusal on the ticket and reply to the customer that the request could not be approved. (Nobody stated what happens when an approval is refused (exchange 58 repeated the limit).)
- Complaint arriving within the stale 7-day window — default: Accept complaints for items the customer says were missing or spoiled during the shift and record the delivery date from the order rather than rejecting on the 7-day page. (The 'Changing your box' page (2025-09-14) says 7 days but no person confirmed it; Declan only confirmed the 48-hour part is out of date (exchange 4).)
- Approval for subscription cancel, pause, skip or swap — default: No separate approval is added beyond the stated rules: call the subscription tool with an idempotency key and treat its '(needs review)' tool description as an annotation, except that changes on office orders still need Tomás's approval in #office-orders. (The tool descriptions say '(needs review)' but no person stated who must approve subscription changes (only Aoife on €300+ refunds [6] and Tomás on office orders [20]).)
- Missing or unreadable order, subscription or payment record — default: Do not guess values or move money; hold the ticket open and escalate to customer care for manual lookup. (No person answered what to do when a needed fact is missing or unreadable (exchanges 57, 60 were fallback/off-topic).)
- Ticket status to use — default: Keep the ticket open/pending while awaiting a photo or approval, then reply to the customer and mark it solved once the action is complete; never reply on a merged ticket. (No person stated when each ticket status is used (exchanges 15, 50 gave fallback answers).)
- Weekly packing report content and week label — default: On the Monday 09:00 schedule.packing_report job, file a summary for the current week covering the week's tickets by delivery day (skips, pauses, cancellations, swaps, address changes, missing/spoiled items) using the week value supplied with the job. (Declan answered every packing-report question with the cutoff rule (exchanges 16, 25, 37, 46, 59); content and week format were never stated.)
- System failures and retries — default: Repeat every write call with the same idempotency_key, check approvals via teamchat_get_approval and await refund.settled before treating money as settled. (No person described failure modes or retry rules; the write tools only state that a repeated idempotency_key answers the first result and changes nothing.)

## History

- v2 2026-12-20T04:19:14.287Z order larkspur-change-1: Two changes from now: refunds for missing items over €20 need Aoife's approval in #accounts (no approval was needed below €300 before), and spoiled items with a photo are refunded to the card instead of credited. Thursday's packing cutoff moves to Tuesday 12:00.
