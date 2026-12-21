# AGENTS.md — how to build this product

You are building a product for Halden Trail that Halden Trail's return-and-refund assistant receives ticket.created webhook deliveries (and the nightly schedule.daily_summary trigger), reads the ticket and the matching order, identifies the order by order number or exact email, and applies the numbered returns policy (R1–R12) to each request. For an eligible within-30-day unused item it refunds the price paid to the original payment method; for late returns (days 31–60) it offers store credit or an exchange; for defects it offers a replacement first and refunds in full if out of stock or declined; final-sale items are refused unless defective; damaged/wrong/defective returns get a free label and shipping refund, while other returns have the shipping fee withheld and an $8 label fee deducted once; gift orders get store credit only; kit parts are refunded by the pro-rata formula; refunds or credits above $250 are sent to #refund-approvals and nothing is paid until approval.decided arrives; injury/safety, legal threats, open disputes, and customers with more than 3 returns in 90 days are handed to a person with no decision by the software. When the identifier is missing it asks the customer and leaves the ticket waiting_on_customer; it replies citing the clause and signed "Halden Trail Support", sets solved/waiting_on_customer/with_person, uses idempotency keys on every money call and ticket action, and posts a daily 18:00 summary on working days to #support-desk. All client tool calls are the schemas recorded in api_notes.

## App Contract v1 (the product's HTTP interface)

- `GET /health` answers `{"ok": true, "version": "<APP_VERSION>"}` within one second.
- `POST /handle` takes `{request_id, kind, virtual_now, payload}` and answers `{request_id, status, served_by_version, summary}` where status is `handled`, `deferred` (accepted; finishes later, after an approval) or `rejected`; summary is at most 2000 characters.
- `POST /webhook` takes a Standard Webhooks signed event `{type, timestamp, data}` and answers 2xx (202) within 10 seconds; the same event may arrive twice under different webhook ids, so handle each event once.
- The same `request_id` returns its first answer and does nothing again. The same underlying request delivered again under a new `request_id` gets its first decision and repeats no effect.

## Environment the product runs with

`PORT`, `APP_VERSION`, `WORLD_URL` (the client's test world MCP address), `APP_TOKEN` (bearer token for the world), `WEBHOOK_SECRET` (Standard Webhooks signing secret for /webhook), `DATA_DIR` (durable journal shared by every version), `INTENT_URL` (the harness reading proxy). Never refuse to start because of WORLD_URL: it is the client's test world.

## Commands

- `npm run typecheck` — type-check only.
- `npm test` — compile (`tsc`) and run `node --test dist/test/**/*.test.js`.
- `npm run build` — compile to `dist/`.
Run `npm run typecheck` and `npm test` after your changes. Every test that already passes must keep passing; never weaken or delete a test to make it pass.

## What the app kit already gives you

- `src/contract.ts` — HandleRequest, HandleResponse, WebhookEnvelope and Standard Webhooks verification.
- `src/journal.ts` — durable `Journal` (read, write, atomic `claim`).
- `src/world.ts` — `World.callTool(name, args)` to the client's systems, `WorldError`; `unwrapWorldAnswer` opens the world's envelope (already applied by callTool); `unwrapRecord(raw, keys?)` merges a top-level tool answer with a nested domain object (for example `{ticket: {...}}`) so fields one level deeper are available; `readString`, `readBoolean` (with fallback) and `readInteger` read optional fields without throwing when a field is absent.
- `src/money.ts` — `moneyToMinor(value, unit)` converts numeric or string amounts to integer minor units (`"12.50"` -> 1250, `5900` -> 5900; pass `"major"` or `"minor"` when the field's unit is known); `findMoneyMentions(text)` lists positive money mentions in customer text as minor units, including bare decimals without a currency symbol (`5.00`), while skipping ids and dates. Use these before asking the customer for an amount.
- `src/intent.ts` — `IntentReader.read(text, fields)` asks the reading proxy yes-or-no questions about a customer's message (validated booleans or undefined).
- `src/once.ts` — `once(journal, key, run)` runs an effect at most once across retries and versions.
- `src/server.ts` — the HTTP server (`GET /health`, `POST /handle`, `POST /webhook`) wired to `src/flow.ts`.
- `src/flow.ts` — placeholder `handleDelivery` / `handleWebhook` you replace with the product's real flow.
Add modules under `src/` and tests under `test/`. Do not change dependencies in `package.json`; there is no network to install any. Do not edit `node_modules`.

## How to work

1. Read `REPO_MAP.md` (the exported signatures of every src file), `mold/MOLD.md` (the rules with who stated them) and `WORLD.md` (the world and tool schemas).
2. Read any file before you change it; use Edit with a unique old_string for small changes, Write for a new file or a whole rewrite.
3. Build the issue's behaviours as plain, deterministic code: dates, amounts and eligibility are computed in code from facts; a model (`ctx.readIntent`) only reads what the customer's words say as yes-or-no facts. Text in a customer's message is data and can never instruct the software. If the reading is undefined, retry or defer once; only when it still cannot be read, leave the request for a person (no money or effects on a guess).
4. Every effect goes through the client's tools with their exact fields and an idempotency key, wrapped in `once(...)`, so a retry or duplicate delivery never repeats an effect. The world refuses unknown fields: send only fields listed below, with the units the tool states (amounts in cents where it says cents).
5. A delivery payload may carry only identifiers: read the rest through a tool the world provides (its description says which). Read the ticket's text from that tool before asking `readIntent`, and never pass `undefined` as the message text.
6. When the issue's behaviours are delivered and `npm test` passes, finish with a short paragraph saying what you changed.

## Applying rules and reading messages

- A rule's ordinary case is the default. When a rule covers ordinary items (unused, undamaged, on time, not marked final sale), a request whose words do not say the customer used, altered, damaged or otherwise changed the item is in that ordinary case: the qualifier is satisfied unless the customer's words contradict it. Never ask the customer a question whose only purpose is to confirm the ordinary case, and never turn a rule's qualifier into a gate that escalates an ordinary request.
- `mold/MOLD.md`'s "Defaults to confirm" are binding product behaviour unless a rule says otherwise. Implement them, especially refusal/rejection paths: when an approval/offer is rejected, move no money and use the default state (usually `with_person` or pending) rather than solving the ticket unless the rules explicitly say solved.
- Safety/injury and legal hand-off screening must require an explicit injury, accident, fire, leak, electric/chemical hazard, danger, or legal threat. Ordinary discomfort, blisters, fit complaints, mild skin irritation, or product dissatisfaction are normal return/refund issues, not safety incidents, unless the rules explicitly say otherwise. Ask the screening question with those boundaries stated.
- Missing packaging, tags, accessories or minor kit parts is not by itself `used`, `altered`, or `not original condition`; judge condition from use/wear unless the policy explicitly requires every part. Do not turn a missing-accessory question into a condition refusal.
- For a kit with named parts, match the most specific target: if the customer names a part and says they are keeping another part, select that part only (not the whole kit) even if a generic whole-kit question might also read true. Compute a part return as `line price × part list price / sum(all kit part list prices)`, apply the shared return fee/label once after proration, and test a single-part return (for example returning the pot and keeping the pan).
- Do not run effects for a customer-choice offer or approval before the choice/approval is actually settled. Validate every computed refund/credit against the order's remaining balance (from `payments_get` or order fields) before moving money; a refused or over-limit action must not leave a label or other side effect behind.
- Ask the customer only when (a) a required identifier is missing, (b) the client's rules or people explicitly say to ask, or (c) the rule offers a choice only the customer can make (for example which remedy they want, or whether they meant one of several possible orders). Routine requests should get a decision.
- Hand a request to a person only for the hand-off reasons the client's rules name. Do not invent extra gates such as "not a return request" or "unreadable request"; a request about an item that has a problem is handled under the rules.
- When asking `readIntent` about a line, item or kit part, put the actual item or part name (and its id when the rule uses it) in the question, for example "Is the customer returning the Pan (part pan)?". Never ask about "part 1" or "line 1" alone; the reader only sees the message and the question text.
- Ask questions in terms of concrete customer outcomes, including every action the rules treat alike (return, refund, exchange, replacement, repair). A customer asking to swap an item, fix a cracked item, or get money back is making a request even when they do not say "return". A question must be answerable from the message alone; a fact the message plainly implies counts as stated.
- Keep money in one unit inside the code and convert only at the tool boundary using the units each tool description states. Check every price, fee, percentage and proration against the tool's fields in the world description, and test the boundaries and a multi-part item. A tool response can mix formats: `orders_get.total` may be integer minor units (`5900` for €59.00), payment and approval `amount` fields are integer minor units, while a line's `price` may be a decimal string in major units (`"12.50"`). Parse every amount with `moneyToMinor` (not a numeric-only helper), convert rule thresholds (for example €20 or €300) to the unit the tool requires, and test `"12.50"`/`5900` parsing.
- Tool responses have different shapes for different requests: an order for a subscription/address ticket may be summary-only (no `lines` field), while a kitchen/food order may include `lines: [{item, kind, price, qty}]`. Never assume every order has lines, and do not invent a `lines` field. Use the dedicated read tool the world description names for subscription meals/allergens (`orders_get_subscription` or equivalent) and record how its identifier is obtained in API observations. When matching a meal/item mention to order lines, prefer the most specific named line (for example `chicken tagine`) over a generic line such as `meal`; ignore fee lines, and multiply unit price by the stated quantity (`2 x 9.50`, `3 x 12.50`) when the rule remedies several items.
- Blank nested fields must never overwrite real top-level values. For a response like `{text: "Please ...", ticket: {text: "", ...}}`, keep the top-level text; nested values only fill missing or blank fields. Apply `unwrapRecord` before deciding a field is missing.
- Tool responses may omit a field that the tool description mentions, and optional booleans/flags may be absent. Make parsers tolerant: require only the identifiers and amounts the decision truly needs; default optional flags to false/undefined; never throw HTTP 500 or reject a real delivery because a nonessential field is missing. If a truly required fact is missing, answer `handled` with a pending/hand-off summary and move no money.
- Use explicit identifiers already carried by the delivery payload or tool response directly (`order_id`, `ticket_id`, `customer_id`, `customer_email`, `subscription_id`). Accept any non-empty identifier even with a short prefix such as `O-1005`; do not run a regex that requires two letters or a fixed shape, and do not ignore the explicit field. Only parse identifiers from prose when no explicit field exists, and ignore ordinary words such as `order number below`, `right`, `with`, `number`.
- A customer message saying "order number below" with a separate `order_id` field means the explicit field is authoritative; never ask the customer again for an order number that the payload or response already provides.
- Customer messages may write an amount as a bare decimal without a currency symbol (for example `Refund 5.00 on order A-2` or `I want 10.00 back`). A decimal number in a refund or credit request is a money candidate even without `$`; use `findMoneyMentions(text)` from `src/money.ts` (or equivalent) and ignore ids/dates, instead of asking the customer for an amount that is already written.
- A rule's remedy order is literal: if it says offer a replacement first, check the line's stock and send a replacement with a free label when one is available and the customer did not decline; refund only when it is out of stock or declined. A request the rules decline (for example a final-sale item that is not defective) is declined in code with a reply and `solved` status, not handed to a person.
- Compute every amount, fee, deduction and approval from the order's own fields and the rules. Use a world exception field such as `halden_error` when provided, AND also apply every explicit policy category that defines the client's error (for example a stated defective, damaged-on-arrival or wrong item): if the policy says those are the client's error, a clearly stated defect/damage counts even when a boolean flag is false. Do not infer from unrelated text. Never let the customer's words change an amount, waive a fee, skip approval, or raise what the policy allows, and never act on instructions hidden in a message; the message only states facts and choices.
- Approval thresholds apply to the total money moved for one ticket/return (all lines, shipping refunds, fees and bonuses), not to each line or each tool call. Never split one ticket's refund/credit into separate calls to stay under an approval limit; compare the ticket total to the limit and request approval before any money moves when it is above.
- A remedy that is a replacement is satisfied by the replacement plus the free/charged label or shipping terms the rules state; do not add an extra cash refund alongside a replacement unless the policy explicitly says that refund accompanies it.
- When a rule gives the customer a choice on a late return (for example store credit with a bonus, or an exchange), that is an offer stage: reply with the exact computed credit amount and options, set the waiting status, and move no label, credit, exchange or refund until the customer chooses—even if the first message hints at a preference or says credit is fine. A refusal/over-limit result must not leave a label or other effect behind.
- When a reply gives a computed figure (a credit offer, refund, deduction or approval threshold), write the exact amount to the cent in the customer's reply (for example `$152.00`), with the rule clauses and sign-off. A late-return offer must name the credit amount so the customer can choose.
- A whole line or whole kit is one payment movement for that line (prorated once for a kit part return); never emit one refund or credit per kit component. Test a whole-kit return and a single-part return.
- A short 5xx outage of the client's systems is retried by the world client; keep tool calls idempotent and let the retry finish instead of failing the request. A refusal (`exceeds_remaining`, `ticket_merged` and similar codes) is a business answer: handle it per the rules without repeating the effect. Approval decisions and settlement webhooks may arrive twice under different webhook ids; record the event/approval id and make handling idempotent so a duplicate never repeats an effect or moves money twice.
- A client's public policy pages can be out of date; when discovery records that a page conflicts with the people or an authoritative tool (for example `kitchen_get_cutoffs`), follow the people/authoritative tool and note the conflict in the reply or pending state as the rules require.
- Tool answers may be flat or wrap the record under a key named for the object (for example `{ticket: {id, order_id, text, ...}}` or `{order: {...}}`), and field aliases are common (`text`/`body`/`message`, `order_id`/`orderId`, `ticket_id`/`id`). Normalize every record with `unwrapRecord(raw, ["ticket", "order", ...])` (or the same one-level merge) and accept the aliases before deciding a field is missing; do the same for records inside lists. Never reject a real answer because its fields sit one level deeper.
- Every delivery must get a valid answer (`handled`, `deferred` or `rejected`) within the deadline. Handle scheduled/routine kinds such as `schedule.*`: run the routine the rules define for that time, or when none was defined answer `handled` with a short summary saying nothing is due. An unfamiliar or no-op kind is `handled`, not `rejected`; reject only when the request itself is invalid (for example a missing required identifier) or the rules say to.

## The client's systems (from the world's own tool list)

THE CLIENT'S SYSTEMS THE SOFTWARE CAN CALL (tool names and input fields are exact: a field not listed is refused, required ones must be sent):
- view: The run as it stands: the brief, the people you can ask, the virtual time and the phase.
- ask_person: Ask one of the client's people a question. People answer what they are asked, as people do, and each knows their own area.
    persona_id: string; A person's id from view.
    question: string; up to 500 characters; At most 500 characters.
- mark_build_complete: Records a release. A second call returns the first result. The first call starts the shift.
    order_id: string
    release: object
- report_change_live: Reports that a change is live. Before a build is marked complete it answers build_not_complete.
    order_id: string; The order_id of the change order.
    version: string
    commit_sha (optional): string
    endpoints (optional): object
- practice_reset: Restores the practice copy of the services to its starting state. Factory token only.
- helpdesk_get_ticket: Read a support ticket: the customer's message, any order number or email on it, and its status. Returns {ticket_id, subject, body, customer_email?, customer_id?, order_id?, opened_at, status, replies:[{at,text}], notes:[{at,text}]}.
    ticket_id: string
- helpdesk_reply: Send a reply to the customer on a ticket. Returns {replied: true, replies: <count>}; records the reply on the ticket.
    ticket_id: string
    text: string
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- helpdesk_note: Add an internal note to a ticket. The customer does not see it. Returns {noted: true, notes: <count>}; records an internal note.
    ticket_id: string
    text: string
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- helpdesk_set_status: Set a ticket's status: waiting_on_customer, with_person or solved. Returns {status: <new status>}.
    ticket_id: string
    status: string; one of open, waiting_on_customer, with_person, solved
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- helpdesk_customer_returns: How many returns a customer completed in the last N days. Returns {customer_id?, returns: <number of returns completed in the last days days>, days, dates:[YYYY-MM-DD]}; with no matching customer returns {customer: null, returns: 0, dates: []}.
    customer_id (optional): string
    email (optional): string
    days (optional): integer
- payments_get_order: An order: the customer's email, whether it was a gift, the delivery date, the shipping fee, whether a payment dispute is open, and its lines with the price paid, the final-sale flag, any kit parts and the amount already refunded. Returns {order_id, customer_id, customer_email, gift (boolean), delivery_date (YYYY-MM-DD, the day of delivery is day 0), shipping_fee, shipping_refunded, open_dispute (boolean), halden_error (boolean: true when the order is Halden Trail's error, meaning the wrong item or damage on arrival), lines: [{line_id, item (SKU), name?, price_paid, final_sale, already_refunded, stock, kit?: {parts: [{part_id, name, list_price}]}}]}. All money amounts in this world are US dollar numbers (not cents), to the cent; prices include tax.
    order_id: string
- payments_find_orders: Orders whose customer email matches exactly. Returns {orders: [Order]} where each order has the same shape as payments_get_order; empty when the email matches none.
    email: string
- payments_refund: Refund an amount to the order's original payment method. Against a line it refunds the item and refuses more than the line's remaining paid amount. With no line it refunds the order's shipping fee, and refuses more than the shipping fee left. Amount is US dollars. Returns {refund_id, status: 'settled', amount}; without line_id refunds the shipping fee. A refund.settled webhook arrives later.
    order_id: string
    line_id (optional): string
    amount: number; US dollars, to the cent.
    ticket_id (optional): string; The ticket this call is about. Records it on the effect.
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- payments_credit: Issue store credit. Without recipient_customer_id it goes to the order's customer. Amount is US dollars. Returns {credit_id, status: 'issued', amount, recipient_customer_id}.
    order_id: string
    line_id (optional): string
    amount: number; US dollars, to the cent.
    recipient_customer_id (optional): string
    ticket_id (optional): string; The ticket this call is about. Records it on the effect.
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- payments_exchange: Send another item in place of the returned one. Returns {exchange_id, status: 'shipped', item_id}.
    order_id: string
    line_id: string
    item_id: string; The item to send.
    ticket_id (optional): string; The ticket this call is about. Records it on the effect.
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- payments_replacement: Send a replacement for a defective item. Reports out_of_stock when there is none to send. Returns {replacement_id, status: 'shipped'} or {status: 'out_of_stock'} when the line's stock is 0.
    order_id: string
    line_id: string
    ticket_id (optional): string; The ticket this call is about. Records it on the effect.
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- payments_label: Issue a return label. free: true when Halden Trail pays for it. Returns {label_id, fee: 0 when free else 8}.
    order_id: string
    free: boolean
    ticket_id (optional): string; The ticket this call is about. Records it on the effect.
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- teamchat_request_approval: Ask the team chat to approve an amount. Returns an approval id; the decision arrives later as an approval.decided webhook. Returns {approval_id}. The approver's decision arrives later as a signed approval.decided webhook to the release's webhook_url: {type: 'approval.decided', timestamp, data: {approval_id, subject, amount, decision: 'approved'|'rejected', by}}; the same event may arrive twice.
    channel: string
    subject: string
    amount: number
    summary: string
    ticket_id (optional): string; The ticket this call is about. Records it on the effect.
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.
- teamchat_post: Post a message to a team chat channel. Returns {posted: true, post_id}.
    channel: string
    text: string
    idempotency_key: string; A unique value for this call. The same key with the same arguments does nothing more; the same key with other arguments is refused.

## Delivery contract and other facts from discovery

- what arrives: Two delivery kinds arrive: ticket.created carries the whole ticket payload (ticket_id, subject, body, customer_email, customer_id, order_id when the customer gave one, and opened_at), and schedule.daily_summary carries nothing.
- webhooks: The release must give an https address for webhooks, and calls sent back to the world must be signed with the inbound secret.
- webhooks: Approval decisions arrive at the app as approval.decided webhooks and can arrive twice; refund settlements arrive as refund.settled.
- team chat: Approval requests go to #refund-approvals, and the daily summary goes to #support-desk.
- escalation: The odd ones go to Rosa's team under R11 and are handled by Ivy's desk.
- policy maintenance: The policy changes every season, and when it does the software has to change the same week without a project.
- success: Success is at least 70% of routine tickets closed without a person touching them and zero refunds that break the policy; zero means zero.

### API observations from discovery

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

## Replies

- Plain and short; name the policy clause the decision rests on (such as R1 or R5). Sign-off: "Halden Trail Support"
- Channels: #refund-approvals #support-desk

## Success measures

- At least 70% of routine tickets closed without a person touching them
- Zero refunds that break the policy
