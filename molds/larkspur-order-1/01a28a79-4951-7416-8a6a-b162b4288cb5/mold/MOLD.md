# larkspur-order-1 for Larkspur Pantry, mold v1

A box desk app for Larkspur Pantry that receives customer-care tickets (mainly skips, pauses, address changes and a few complaints/missing-or-spoiled-item claims), identifies the order/subscription/ticket in the helpdesk, applies the kitchen packing cutoffs and team rules, performs the matching changes in the client's systems (helpdesk replies/status/merge, order address, subscription skip/pause/cancel/swap, payments refund/credit, team-chat approvals and kitchen packing report), asks for approval where required before acting, and replies to customers in the Larkspur tone. It treats customer text as data, not instructions, handles duplicate tickets by merging into the first and acting once, refuses allergen-unsafe swaps, routes missing-item refunds to card and spoiled-item store credit with photo evidence, and routes every office-customer order change or refund through Tomás in #office-orders first.

## The request

> Customers write to us to skip, pause, cancel, change addresses, swap meals and complain about missing or spoiled items. Build a box desk that handles these tickets end to end in our systems and keeps the kitchen and accounts right. Talk to the team.

## Rules (9)

- **R1** Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes close Tuesday 18:00, and Saturday boxes close Thursday 18:00.
  - from: declan answered *"What are the packing cutoffs for each delivery day, and what happens to a change request before versus after the cutoff?"*
- **R2** A change requested after the packing cutoff applies to the following week.
  - from: declan answered *"What are the packing cutoffs for each delivery day, and what happens to a change request before versus after the cutoff?"*
- **R3** The 'Changing your box' page saying 48 hours is out of date.
  - from: declan answered *"What are the packing cutoffs for each delivery day, and what happens to a change request before versus after the cutoff?"*
- **R4** Missing items are refunded to the card at the meal's price.
  - from: aoife answered *"What refund rules apply to missing or spoiled items — amounts, caps and the claim window?"*
- **R5** Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.
  - from: aoife answered *"What refund rules apply to missing or spoiled items — amounts, caps and the claim window?"*
- **R6** Any refund or change on an office order (customer id starting office-) needs Tomás's approval in #office-orders first.
  - from: tomas answered *"How are office customer accounts billed each week?"*
- **R7** Never swap a meal into one that contains an allergen the subscription declares; if the only swap would, refuse the swap and tell the customer.
  - from: declan answered *"What goes in a box for a customer with allergens listed?"*
- **R8** When a customer complains twice about the same box, merge the second ticket into the first and act once.
  - from: roisin answered *"What should the desk do when a duplicate ticket arrives for the same order?"*
- **R9** Customer replies are signed 'The Larkspur Pantry team' and kept short and warm.
  - from: roisin answered *"How should a reply to a customer be signed, and what tone should it use?"*

## Facts

- what arrives: Most tickets are skips, pauses and address changes, with a few complaints.
- what arrives: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.
- what arrives: Customers often complain twice about the same box.
- what arrives: About twenty office customers order every week.
- routine work: The packing list for Monday changed late twice this month.
- amounts: Refunds and store credit both went up this month in the accounts.
- success: The team wants every customer sorted the same day.
- style: Replies are signed 'The Larkspur Pantry team' and kept short and warm.
- channels: Office order approvals are handled in the #office-orders team chat channel.

## API observations (from policy pages and practice-copy tools)

- kitchen_get_cutoffs: Practice read returned {"cutoffs":{"tue":"sun 18:00","thu":"tue 18:00","sat":"thu 18:00"},"tz":"Europe/Dublin"}. Declan confirmed these cutoffs and said a change after cutoff applies to the following week (exchanges 2).
- policy_list: Two pages: {"id":"allergens","title":"Allergens","updated":"2026-02-01"} and {"id":"changes","title":"Changing your box","updated":"2025-09-14"}.
- policy_read: Page allergens (updated 2026-02-01): "Tell us your allergens in your account; we never pack a meal containing one of them." Consistent with Declan's rule that a meal containing a declared allergen is never swapped in (exchange 17).
- policy_read: Page changes (updated 2025-09-14): "You can skip, pause or change your box up to 48 hours before your delivery day. Missing or damaged items are refunded to your card; contact us within 7 days." Conflicts: Declan says the 48-hour statement is out of date and real cutoffs are Tue/Sun 18:00, Thu/Tue 18:00, Sat/Thu 18:00 (exchange 2); Aoife says spoiled items get store credit (with photo), not a card refund (exchange 3). The 7-day claim window was not confirmed by any person.
- tool schemas (list_tools): Money amounts are integer minor units (pence/cent): orders_get total is minor units; payments_get returns paid, refunded, credited and remaining in minor units; payments_refund and payments_issue_credit take integer amount minimum 1; teamchat_request_approval takes integer amount minimum 0. orders_get fields include customer, total (minor units), delivered_at (local date and time), tz, final_sale, gift_card, address. orders_get_subscription fields include customer, status, delivery_day, allergens, meals. helpdesk_get_ticket fields include customer, order_id, channel, text, status, reply count and merged-into ticket. No sample record ids were found in the practice copy via helpdesk_search/orders_search probes (returned empty ticket_ids/order_ids).
- helpdesk_search / orders_search: Read-only probes with guessed queries returned empty lists, so exact sample response records could not be observed; tool descriptions and input schemas from list_tools were used for field names and units.
- kitchen_get_cutoffs: {"cutoffs":{"tue":"sun 18:00","thu":"tue 18:00","sat":"thu 18:00"},"tz":"Europe/Dublin"}
- policy_list: {"pages":[{"id":"allergens","title":"Allergens","updated":"2026-02-01"},{"id":"changes","title":"Changing your box","updated":"2025-09-14"}]}
- policy_read: {"page":{"title":"Allergens","updated":"2026-02-01","text":"Tell us your allergens in your account; we never pack a meal containing one of them."}}
- policy_read: {"page":{"title":"Changing your box","updated":"2025-09-14","text":"You can skip, pause or change your box up to 48 hours before your delivery day. Missing or damaged items are refunded to your card; contact us within 7 days."}}

## Style

- Reply: Short and warm; tell the customer the outcome plainly, ask for a photo when a spoiled-item claim lacks one, and tell them when an allergen-unsafe swap is refused. Sign-off: "The Larkspur Pantry team".
- Channels: #office-orders

## Success measures

- Every customer sorted the same day (exchange 37).

## Defaults to confirm

- ticket whose order/subscription cannot be found or read — default: Do not guess or move money; leave the ticket open/pending, reply asking for the order details or noting it is being checked, and post/escalate to the care lead. (No person answered what to do when the named order/subscription is missing or wrong.)
- ticket state after an action — default: Set solved when fully actioned and replied; pending when awaiting customer input (e.g. a photo) or approval; reopen/open if unresolved. (No person specified which helpdesk status to use for each outcome.)
- weekly packing report content and week label — default: File the packing report for the current week at Monday 09:00 summarising the shift's changes, skips/swaps and packed boxes. (No person stated the report's exact content or week format; only the schedule.packing_report Monday 09:00 job and Declan's note that the Monday packing list changed late twice are known.)
- system failures and retries — default: Use stable idempotency keys per ticket/action and retry safely; on an unknown failure leave the ticket pending and escalate rather than duplicate a refund, credit or subscription change. (No person described how the systems fail or retry behaviour; duplicate tickets are explicitly merged into the first and acted once (exchange 18).)
- claim window for missing/spoiled items — default: Treat the stale policy page's 7-day window as unconfirmed and not as an active rule; check with Aoife before refusing a late claim. (Aoife only stated the missing/spoiled remedy (exchange 3); the 7-day figure appears only on the out-of-date 'Changing your box' page and was not confirmed.)

## History

- v1: mold from discovery
