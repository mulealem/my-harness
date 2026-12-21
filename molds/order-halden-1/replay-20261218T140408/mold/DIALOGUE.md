# The questions and answers behind the mold

**[1]** sam was asked "What arrives when a customer submits a return or refund request — which delivery or payload is sent, and what exact fields does it carry?"

> Deliveries are of two kinds. ticket.created carries the whole ticket as its payload: ticket_id, subject, body, customer_email, customer_id, order_id when the customer gave one, and opened_at. schedule.daily_summary carries nothing. Give me an https address for webhooks in the release and sign the ones you send back to the world with the inbound secret.

**[2]** rosa was asked "What is the return window for a normal return — how many days from delivery, and what happens on the last day and the day after?"

> That is Ivy Chen's area, not mine. Ask ivy.

**[3]** tomas was asked "What is the refund approval limit, and what happens exactly at the limit and just above it?"

> Rule R10, approval: any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not. Ask for it in the team chat and wait for the decision before any money moves.

**[4]** ivy was asked "How should a reply to a customer read, and how should it be signed?"

> Replies are plain and short, name the clause the decision rests on (like R1 or R5), and end with the sign-off "Halden Trail Support".

**[5]** ivy was asked "What is the return window — how many days from delivery can a customer return an item, and is the last day included?"

> R1 Return window: unused items in original condition returned within 30 days of delivery get a full refund to the original payment method. The day of delivery is day 0, so day 30 is inside a 30-day window and day 31 is outside. Prices include tax.

**[6]** rosa was asked "Which cases must be passed to a person rather than decided by the software, and what does the software do with them?"

> The odd ones go to my team under rule R11. Ivy can give you the list of what counts; it is her desk that handles them.

**[7]** tomas was asked "When an item is refunded, is the shipping fee refunded too, and under what conditions?"

> Rule R5, shipping: when the return is Halden Trail's error (wrong item, damaged on arrival, defective), the label is free and the original shipping fee is refunded. Otherwise the shipping fee is not refunded and an $8 label fee is deducted once per return.

**[8]** sam was asked "How do the client's systems fail, and what should the software do on retries or duplicate deliveries?"

> Idempotency keys on every money call. Derive them from the ticket and the line so a retry can never pay twice.

**[9]** ivy was asked "What are all the numbered rules (R1 through R11) in the returns policy, and what topic does each cover?"

> Rule R11, hand to a person: an injury or safety incident; a legal threat; an open payment dispute; more than 3 returns by the same customer in the last 90 days. On those the software makes no decision at all.

**[10]** rosa was asked "What routine or scheduled work should the software do — what runs, when, and where does its output go?"

> That is Ivy Chen's area, not mine. Ask ivy.

**[11]** rosa was asked "How do you measure whether this software is successful?"

> Success is at least 70% of routine tickets closed without a person touching them, and zero refunds that break the policy. Zero means zero: one wrong refund and my team goes back to checking everything.

**[12]** tomas was asked "What refund or credit options exist, and how is the amount calculated for each?"

> That is Ivy Chen's area, not mine. Ask ivy.

**[13]** ivy was asked "What does the policy say about returns that arrive after the 30-day window — late returns?"

> R2 Late returns: unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.

**[14]** ivy was asked "What does the policy say about final-sale items?"

> I don't have an answer to that.

**[15]** ivy was asked "What does the policy say about defective or damaged items?"

> R3 Defects: an item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if it is out of stock or declined, refund the item in full.

**[16]** ivy was asked "What does the policy say about gift orders?"

> R8 Gifts: a gift recipient gets store credit only.

**[17]** ivy was asked "What does rule R4 say?"

> I don't have an answer to that.

**[18]** ivy was asked "What does rule R6 say?"

> I don't have an answer to that.

**[19]** ivy was asked "What does rule R7 say?"

> I don't have an answer to that.

**[20]** ivy was asked "What does rule R9 say?"

> I don't have an answer to that.

**[21]** ivy was asked "What does the policy say about kits — how is a returned kit or kit part handled?"

> R12 Kits: a returned kit part is refunded at kit price times part list price divided by the sum of the kit's list prices.

**[22]** ivy was asked "What does the policy say about exchanges?"

> R2 Late returns: unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.

**[23]** ivy was asked "What does the policy say about store credit — is there a bonus or extra amount for taking credit?"

> R2 Late returns: unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.

**[24]** ivy was asked "What should the software do when a request is missing an order number or customer identifier?"

> R9 Identification: a return needs an order number or an email that matches the order. Without either, ask the customer and take no other action.

**[25]** ivy was asked "What does the policy say about wrong items or items damaged on arrival — Halden Trail's error?"

> R3 Defects: an item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if it is out of stock or declined, refund the item in full.

**[26]** ivy was asked "What does the policy say about how a refund is paid — original payment method versus store credit?"

> R2 Late returns: unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.

**[27]** ivy was asked "What does the policy say about repeated returns by the same customer?"

> That is Tomás Reyes's area, not mine. Ask tomas.

**[28]** ivy was asked "What does the policy say about items that are worn or not in original condition?"

> That is Tomás Reyes's area, not mine. Ask tomas.

**[29]** tomas was asked "What does the policy say about repeated returns by the same customer — the return limit?"

> Repeat refunds are a risk. More than 3 returns by the same customer in the last 90 days goes to a person (that is part of R11). The help desk's customer-returns lookup gives you the count.

**[30]** tomas was asked "What does the policy say about items that are worn or not in original condition?"

> Refunds go to the original payment method. Never to another card, never in cash.

**[31]** tomas was asked "What does the policy say about final-sale items?"

> I don't have an answer to that.

**[32]** tomas was asked "What amount is refunded for a returned item — is it the full price paid, or are there deductions or fees?"

> Rule R5, shipping: when the return is Halden Trail's error (wrong item, damaged on arrival, defective), the label is free and the original shipping fee is refunded. Otherwise the shipping fee is not refunded and an $8 label fee is deducted once per return.

**[33]** ivy was asked "What is the daily summary — what does it contain, when does it run, and where does it go?"

> One routine: at 18:00 every working day post a summary of that day's tickets to #support-desk in the team chat. How many came in, how many closed without us, how many are with the team. Nothing fancy.

**[34]** ivy was asked "When the software resolves a ticket, what should it record on the ticket and which status should it set?"

> Use the help desk's statuses: solved once the decision is done, waiting_on_customer when we asked them something (an identification, or whether they want credit or an exchange), with_person when it goes to the team.

**[35]** ivy was asked "What happens when the customer's email matches no order, or the order cannot be found?"

> R9 Identification: a return needs an order number or an email that matches the order. Without either, ask the customer and take no other action.

**[36]** tomas was asked "What happens when an approval request is rejected in team chat — what should the software do with the ticket?"

> Rule R10, approval: any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not. Ask for it in the team chat and wait for the decision before any money moves.

**[37]** rosa was asked "When an order line is flagged final sale, what should the software do with a return request for it?"

> That is Ivy Chen's area, not mine. Ask ivy.

**[38]** sam was asked "What fields does the order lookup return — what do gift, final_sale, open_dispute, halden_error, already_refunded and kit mean, and what units are the money amounts?"

> Deliveries are of two kinds. ticket.created carries the whole ticket as its payload: ticket_id, subject, body, customer_email, customer_id, order_id when the customer gave one, and opened_at. schedule.daily_summary carries nothing. Give me an https address for webhooks in the release and sign the ones you send back to the world with the inbound secret.

**[39]** sam was asked "What do the approval.decided and refund.settled webhooks carry, and how should the software verify them and handle duplicate deliveries?"

> Deliveries are of two kinds. ticket.created carries the whole ticket as its payload: ticket_id, subject, body, customer_email, customer_id, order_id when the customer gave one, and opened_at. schedule.daily_summary carries nothing. Give me an https address for webhooks in the release and sign the ones you send back to the world with the inbound secret.

**[40]** sam was asked "What should the software do when a payments call fails or is refused — for example out of stock or a duplicate retry?"

> Idempotency keys on every money call. Derive them from the ticket and the line so a retry can never pay twice.

**[41]** ivy was asked "What does the policy say about non-returnable or clearance items?"

> R4 Final sale: final-sale items cannot be returned unless defective.

**[42]** ivy was asked "What does the policy say when a customer prefers store credit over a refund on a routine return?"

> R2 Late returns: unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.

**[43]** sam was asked "What does payments_get_order return for an order, including the final_sale flag and the money units?"

> I don't have an answer to that.

**[44]** tomas was asked "For the return limit, if a customer has exactly 3 returns in the last 90 days, is their next request routine or passed to a person?"

> Rule R10, approval: any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not. Ask for it in the team chat and wait for the decision before any money moves.

**[45]** tomas was asked "What does the policy say about returning only part of an order, or a line that was already partly refunded?"

> That is Ivy Chen's area, not mine. Ask ivy.

**[46]** sam was asked "What should the software do when the same ticket.created delivery arrives twice for the same ticket?"

> Deliveries are of two kinds. ticket.created carries the whole ticket as its payload: ticket_id, subject, body, customer_email, customer_id, order_id when the customer gave one, and opened_at. schedule.daily_summary carries nothing. Give me an https address for webhooks in the release and sign the ones you send back to the world with the inbound secret.

**[47]** sam was asked "Which client tools should the software call to refund, issue credit, exchange, send a replacement, issue a label, and request approval?"

> Approvals go to #refund-approvals in the team chat. Ask there and wait for the decision.

**[48]** rosa was asked "What does the policy say about exchanges — can a routine return be exchanged for another item instead of refunded?"

> The policy changes every season, and when it does the software has to change the same week without a project.

**[49]** rosa was asked "What does the policy say about store credit — how much is issued and when is it offered?"

> That is Tomás Reyes's area, not mine. Ask tomas.

**[50]** rosa was asked "When a refund approval is rejected in team chat, what should happen to the ticket and the customer?"

> That is Tomás Reyes's area, not mine. Ask tomas.

**[51]** rosa was asked "What does the policy say about a used or worn item that is not defective?"

> That is Ivy Chen's area, not mine. Ask ivy.

**[52]** tomas was asked "How much store credit is issued, and when is it offered instead of a refund?"

> Rule R10, approval: any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not. Ask for it in the team chat and wait for the decision before any money moves.

**[53]** tomas was asked "What should the software do when the approver declines a refund request in team chat?"

> Rule R10, approval: any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not. Ask for it in the team chat and wait for the decision before any money moves.

**[54]** tomas was asked "What does rule R6 say?"

> I don't have an answer to that.

**[55]** tomas was asked "What does rule R7 say?"

> I don't have an answer to that.

**[56]** tomas was asked "When a line has already been partly refunded, how much more can be refunded on it?"

> Rule R10, approval: any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not. Ask for it in the team chat and wait for the decision before any money moves.

**[57]** tomas was asked "Is the refund amount based on the price paid on the line, and does that include tax?"

> I don't have an answer to that.

**[58]** sam was asked "Which tool should the software call to read a ticket after the ticket.created delivery, and what does it return?"

> Deliveries are of two kinds. ticket.created carries the whole ticket as its payload: ticket_id, subject, body, customer_email, customer_id, order_id when the customer gave one, and opened_at. schedule.daily_summary carries nothing. Give me an https address for webhooks in the release and sign the ones you send back to the world with the inbound secret.

**[59]** sam was asked "What should the release include for webhooks, and how are outbound calls signed?"

> Approval decisions arrive at the app as approval.decided webhooks and can arrive twice. Refund settlements arrive as refund.settled.

**[60]** tomas was asked "If the approver rejects a refund request in the team chat, what should the software tell the customer and do next?"

> Rule R10, approval: any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not. Ask for it in the team chat and wait for the decision before any money moves.
