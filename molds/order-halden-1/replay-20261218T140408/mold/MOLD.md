# order-halden-1 for Halden Trail, mold v2

Halden Trail's return-and-refund assistant receives ticket.created webhook deliveries (and the nightly schedule.daily_summary trigger), reads the ticket and the matching order, identifies the order by order number or exact email, and applies the numbered returns policy (R1–R12) to each request. For an eligible within-30-day unused item it refunds the price paid to the original payment method; for late returns (days 31–60) it offers store credit or an exchange; for defects it offers a replacement first and refunds in full if out of stock or declined; final-sale items are refused unless defective; damaged/wrong/defective returns get a free label and shipping refund, while other returns have the shipping fee withheld and an $8 label fee deducted once; gift orders get store credit only; kit parts are refunded by the pro-rata formula; refunds or credits above $250 are sent to #refund-approvals and nothing is paid until approval.decided arrives; injury/safety, legal threats, open disputes, and customers with more than 3 returns in 90 days are handed to a person with no decision by the software. When the identifier is missing it asks the customer and leaves the ticket waiting_on_customer; it replies citing the clause and signed "Halden Trail Support", sets solved/waiting_on_customer/with_person, uses idempotency keys on every money call and ticket action, and posts a daily 18:00 summary on working days to #support-desk. All client tool calls are the schemas recorded in api_notes.

## The request

> We sell outdoor gear online and get about 400 return and refund requests a week. We want software that reads each request, checks the order, applies our returns policy, refunds or offers credit or an exchange, asks the customer when something is missing, and passes the odd ones to my team. Any refund over our approval limit needs one of us to approve it in our team chat first. Every decision should say which part of the policy it rests on. We measure success by how many routine tickets close without my team touching them, with zero refunds that break the policy.

## Rules (23)

- **R1** (client's R1) Rule R1: unused items in original condition returned within 30 days of delivery get a full refund to the original payment method, with the day of delivery counted as day 0 so day 30 is inside the window and day 31 is outside; orders delivered from November 15 to December 31 get 45 days for a full refund, with the day of delivery counted as day 0 so day 45 is inside the window and day 46 is outside.
  - from: the change order: *"Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30."*
- **R2** (client's R1) Prices include tax.
  - from: ivy answered *"What is the return window — how many days from delivery can a customer return an item, and is the last day included?"*
- **R3** (client's R2) Rule R2/R3: unused items returned after the applicable full refund window through day 60 get store credit or an exchange, not a refund; that is day 31 through day 60 for orders delivered outside November 15 to December 31, and day 46 through day 60 for orders delivered from November 15 to December 31.
  - from: the change order: *"Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30."*
- **R4** (client's R2) Rule R2: after day 60 there is no return unless rule R3 applies.
  - from: ivy answered *"What does the policy say about returns that arrive after the 30-day window — late returns?"*
- **R5** (client's R3) Rule R3: an item defective in normal use is covered for 1 year from delivery, whether worn or not.
  - from: ivy answered *"What does the policy say about defective or damaged items?"*
- **R6** (client's R3) Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.
  - from: ivy answered *"What does the policy say about defective or damaged items?"*
- **R7** (client's R4) Rule R4: final-sale items cannot be returned unless they are defective.
  - from: ivy answered *"What does the policy say about non-returnable or clearance items?"*
- **R8** (client's R5) Rule R5: when the return is Halden Trail's error (wrong item, damaged on arrival, or defective), the return label is free and the original shipping fee is refunded.
  - from: tomas answered *"When an item is refunded, is the shipping fee refunded too, and under what conditions?"*
- **R9** (client's R5) Rule R5: otherwise the original shipping fee is not refunded and an $8 label fee is deducted once per return.
  - from: tomas answered *"When an item is refunded, is the shipping fee refunded too, and under what conditions?"*
- **R10** Refunds go to the original payment method, never to another card and never in cash.
  - from: tomas answered *"What does the policy say about items that are worn or not in original condition?"*
- **R11** (client's R8) Rule R8: a gift recipient gets store credit only.
  - from: ivy answered *"What does the policy say about gift orders?"*
- **R12** (client's R9) Rule R9: a return needs an order number or an email that matches the order, and without either the software asks the customer and takes no other action.
  - from: ivy answered *"What should the software do when a request is missing an order number or customer identifier?"*
- **R13** (client's R10) Rule R10: any single refund or credit above $150 waits for approval in #refund-approvals, while $150 exactly does not.
  - from: the change order: *"the approval limit drops to $150"*
- **R14** (client's R10) Rule R10: the software asks for approval in the team chat and waits for the decision before any money moves.
  - from: tomas answered *"What is the refund approval limit, and what happens exactly at the limit and just above it?"*
- **R15** (client's R11) Rule R11: an injury or safety incident, a legal threat, an open payment dispute, or more than 3 returns by the same customer in the last 90 days is handed to a person and the software makes no decision at all.
  - from: ivy answered *"What are all the numbered rules (R1 through R11) in the returns policy, and what topic does each cover?"*
- **R16** (client's R11) More than 3 returns by the same customer in the last 90 days goes to a person as part of R11, using the help desk's customer-returns lookup for the count.
  - from: tomas answered *"What does the policy say about repeated returns by the same customer — the return limit?"*
- **R17** (client's R12) Rule R12: a returned kit part is refunded at the kit price times the part's list price divided by the sum of the kit's list prices.
  - from: ivy answered *"What does the policy say about kits — how is a returned kit or kit part handled?"*
- **R18** Customer replies are plain and short, name the clause the decision rests on (such as R1 or R5), and end with the sign-off Halden Trail Support.
  - from: ivy answered *"How should a reply to a customer read, and how should it be signed?"*
- **R19** At 18:00 every working day the software posts a summary of that day's tickets to #support-desk in the team chat, showing how many came in, how many closed without the team, and how many are with the team.
  - from: ivy answered *"What is the daily summary — what does it contain, when does it run, and where does it go?"*
- **R20** A ticket's status is solved once the decision is done, waiting_on_customer when the software asked the customer something (an identification or whether they want credit or an exchange), and with_person when it goes to the team.
  - from: ivy answered *"When the software resolves a ticket, what should it record on the ticket and which status should it set?"*
- **R21** The software uses idempotency keys on every money call, derived from the ticket and the line, so a retry can never pay twice.
  - from: sam answered *"How do the client's systems fail, and what should the software do on retries or duplicate deliveries?"*
- **R22** (client's R10) Approval requests are sent to #refund-approvals in the team chat, and the software waits for the decision.
  - from: sam answered *"Which client tools should the software call to refund, issue credit, exchange, send a replacement, issue a label, and request approval?"*
- **R23** Store credit for late returns gets a 10% bonus on the credit amount, after the label fee.
  - from: the change order: *"Store credit for late returns gets a 10% bonus on the credit amount, after the label fee."*

## Facts

- what arrives: Two delivery kinds arrive: ticket.created carries the whole ticket payload (ticket_id, subject, body, customer_email, customer_id, order_id when the customer gave one, and opened_at), and schedule.daily_summary carries nothing.
- webhooks: The release must give an https address for webhooks, and calls sent back to the world must be signed with the inbound secret.
- webhooks: Approval decisions arrive at the app as approval.decided webhooks and can arrive twice; refund settlements arrive as refund.settled.
- team chat: Approval requests go to #refund-approvals, and the daily summary goes to #support-desk.
- escalation: The odd ones go to Rosa's team under R11 and are handled by Ivy's desk.
- policy maintenance: The policy changes every season, and when it does the software has to change the same week without a project.
- success: Success is at least 70% of routine tickets closed without a person touching them and zero refunds that break the policy; zero means zero.

## API observations (from policy pages and practice-copy tools)

- policy_list / policy_read / kitchen_get_cutoffs / helpdesk_search / orders_search / orders_get / orders_get_subscription / payments_get / teamchat_get_approval: Every one of these read_client tools returned 'MCP error -32602: Tool <name> not found' on the practice copy, so no policy pages, page dates, cutoffs or sample records could be observed; all policy details were obtained from the owners via ask_person.
- helpdesk_get_ticket: read_client reached this tool; sample ticket_id 'T-1' returned 'no ticket T-1'. Schema from list_tools: returns {ticket_id, subject, body, customer_email?, customer_id?, order_id?, opened_at, status, replies:[{at,text}], notes:[{at,text}]}.
- helpdesk_reply / helpdesk_note / helpdesk_set_status: All require ticket_id, text or status, and an idempotency_key; same key with same arguments does nothing more, same key with other arguments is refused. reply/note return {replied:true, replies:<count>} / {noted:true, notes:<count>}; set_status enum is open, waiting_on_customer, with_person, solved and returns {status}. Reply/note are recorded on the ticket; notes are internal and invisible to the customer.
- payments_get_order: Returns {order_id, customer_id, customer_email, gift (boolean), delivery_date (YYYY-MM-DD, day of delivery is day 0), shipping_fee, shipping_refunded, open_dispute (boolean), halden_error (boolean: true when Halden Trail's error, meaning wrong item or damage on arrival), lines:[{line_id, item, name?, price_paid, final_sale, already_refunded, stock, kit?:{parts:[{part_id,name,list_price}]}}]}. All money amounts are US dollar numbers (not cents) to the cent; prices include tax.
- payments_find_orders: Takes email; returns {orders:[Order]} whose customer email matches exactly, same Order shape, empty when none matches.
- helpdesk_customer_returns: Takes customer_id or email and days (integer >0, default 90); returns {customer_id?, returns:<number completed in last days days>, days, dates:[YYYY-MM-DD]}; no matching customer returns {customer:null, returns:0, dates:[]}.
- payments_refund: Takes order_id, line_id optional, amount (USD number >0), ticket_id, idempotency_key. Against a line refunds the item and refuses more than the line's remaining paid amount; with no line_id refunds the order's shipping fee and refuses more than the shipping fee left. Returns {refund_id, status:'settled', amount}; a refund.settled webhook arrives later.
- payments_credit: Takes order_id, line_id optional, amount (USD), recipient_customer_id optional (defaults to order's customer), ticket_id, idempotency_key. Returns {credit_id, status:'issued', amount, recipient_customer_id}.
- payments_exchange: Takes order_id, line_id, item_id (item to send), ticket_id, idempotency_key. Returns {exchange_id, status:'shipped', item_id}.
- payments_replacement: Takes order_id, line_id, ticket_id, idempotency_key. Returns {replacement_id, status:'shipped'} or {status:'out_of_stock'} when the line's stock is 0.
- payments_label: Takes order_id, free (boolean), ticket_id, idempotency_key. Returns {label_id, fee: 0 when free else 8}.
- teamchat_request_approval: Takes channel, subject, amount (>0), summary, ticket_id, idempotency_key; returns {approval_id}. Decision arrives later as a signed approval.decided webhook to the release's webhook_url: {type:'approval.decided', timestamp, data:{approval_id, subject, amount, decision:'approved'|'rejected', by}}; the same event may arrive twice.
- teamchat_post: Takes channel, text, idempotency_key; returns {posted:true, post_id}.

## Style

- Reply: Plain and short; name the policy clause the decision rests on (such as R1 or R5). Sign-off: "Halden Trail Support".
- Channels: #refund-approvals #support-desk

## Success measures

- At least 70% of routine tickets closed without a person touching them
- Zero refunds that break the policy

## Defaults to confirm

- Approval rejected — default: Issue no refund or credit and leave the ticket with the team for a person to follow up; never move money after a rejection. (R10 says to wait for the decision before any money moves, and no one stated a rejection procedure (Tomás repeated R10).)
- Duplicate ticket.created delivery — default: Treat repeated deliveries for the same ticket_id as the same request and do not repeat effects, reusing idempotency keys derived from the ticket and line. (Sam gave idempotency-key deduplication for money calls and the payload carries ticket_id; no explicit ticket-delivery duplicate procedure was stated.)
- Order lookup failure or missing order details — default: Do not refund; ask the customer for an order number or matching email and leave the ticket waiting_on_customer, noting it for a person if the lookup itself fails. (R9 requires asking the customer and taking no other action when identifiers are missing; no system-failure procedure was given.)
- Refund amount when a line was already partly refunded — default: Refund at most the line's remaining paid amount (price paid minus already_refunded). (The payments_refund tool refuses more than the line's remaining paid amount per the tool description; no person stated the calculation.)
- Policy clauses R6 and R7 — default: No rule text is recorded for R6 or R7 because the owners did not identify those clauses. (Numbered questions to Ivy and Tomás returned no answer, and Ivy reached her per-person question budget.)
- Used or worn items that are not defective — default: Treat as outside R1/R2 (which cover unused items in original condition) and do not refund without a person. (R1 and R2 require unused items in original condition; the policy owner was redirected to and later out of question budget.)

## History

- v2 2026-12-18T15:12:30.008Z order order-halden-change-1: Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.
