---
id: 16
title: "Day 31–60 late-return line is dropped in mixed multi-line tickets"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:58:44.534Z
closed_by_commit: e834650298b28e86a60faa97c159b562444121a5
closed_at: 2026-12-18T15:00:26.936Z
---

## What to fix
When one line of a ticket is past day 30 but within day 60 (e.g. a non-final-sale item) and another line is refused (e.g. final sale), assessTarget produces a late_offer for the first and refuse for the second. src/ticket-flow.ts only handles outcomes.every(late_offer) at 609-678; the mixed branch at 686-695 ignores late_offer targets, and when there are no active refund/replacement/exchange entries, 758-773 sends only the refusal and sets the ticket solved. The eligible late item never receives the required store-credit/exchange offer, no exact credit amount is named, and the ticket status is solved instead of waiting_on_customer. Evaluate each target: refuse the ineligible line, persist/offer credit or exchange for the late line with its computed amount, set waiting_on_customer (or otherwise keep it pending for the customer choice), mention both lines in the reply, and move no label/money for the late line until the choice is made.

## Rules behind it
- **R3**: Rule R2: unused items returned on day 31 through day 60 get store credit or an exchange, not a refund.
- **R20**: A ticket's status is solved once the decision is done, waiting_on_customer when the software asked the customer something (an identification or whether they want credit or an exchange), and with_person when it goes to the team.

## What the verification found
- **R3** (not_met): The all-late case works (src/policy.ts:179-214; src/ticket-flow.ts:609-678 offers credit/exchange, waits and moves no money), but in a mixed ticket containing a day 31-60 line and another outcome such as a final-sale refusal, src/ticket-flow.ts:686-695 filters activeEntries to refund/replacement/exchange only, 758-773 handles only refused lines, and the late_offer target is never offered or mentioned. The ticket is solved without the R2 choice.
- **R20** (not_met): Most paths set solved/waiting_on_customer/with_person correctly (src/ticket-flow.ts:457,659,974,1095; src/continuations.ts:297,369,438,542,716), but in the mixed day 31-60 + final-sale case described under R3, src/ticket-flow.ts:758-772 sets solved and ignores the late-return line that still requires a customer credit/exchange choice; it never reaches waiting_on_customer.
