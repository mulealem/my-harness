---
id: 8
title: "Daily 18:00 working-day summary to #support-desk"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: plan
created_at: 2026-12-18T14:08:49.498Z
closed_by_commit: 1c7d5e83fb3ec1c2b73c08cb5e99155862a01730
closed_at: 2026-12-18T14:34:33.974Z
---

## What to build
Create `src/summary.ts` and wire `schedule.daily_summary` in `src/flow.ts`; update `src/ticket-flow.ts` to record ticket ledger entries. Maintain a durable ledger in the journal (`summary-ledger` keyed by ticket id) updated by `ticket-flow` when a ticket is opened/resolved: `{ticketId, openedDate, solvedWithoutTeam, withTeam}`. `openedDate` is the UTC calendar date of the ticket's `opened_at` (or first delivery `virtual_now` if absent); `solvedWithoutTeam` is set only when the software itself reaches solved without first going to with_person; `withTeam` is the current with_person status. `summary.ts` exports `recordTicket(journal, entry)` and `runDailySummary(virtualNow, deps)`: it treats Monday-Friday as working days, does nothing (returns handled, summary 'nothing due') before 18:00 or on Saturday/Sunday, and at/after 18:00 on a working day computes, for tickets whose openedDate is that UTC date, `received` = count, `closedWithoutTeam` = count with solvedWithoutTeam, and `withTeam` = count currently with_person. It posts one message with all three counts to '#support-desk' using `teamchat_post {channel:'#support-desk', text, idempotency_key}` through `Effects`, with key `summary:<YYYY-MM-DD>`, and records the posted day so a second schedule delivery on the same date makes no second post. All client calls use the exact tool names, fields and units in AGENTS.md (no amount field on teamchat_post). Posting zeros is still a post on a working day at 18:00. The message is plain: date and the three labelled counts. `flow.handleDelivery` routes `schedule.daily_summary` (which carries no payload requirements) to this routine and still replays by request_id first; unknown kinds remain handled no-ops.

## Rules behind it
- **R19**: At 18:00 every working day the software posts a summary of that day's tickets to #support-desk in the team chat, showing how many came in, how many closed without the team, and how many are with the team.
  - from ivy answered "What is the daily summary — what does it contain, when does it run, and where does it go?"
- **R20**: A ticket's status is solved once the decision is done, waiting_on_customer when the software asked the customer something (an identification or whether they want credit or an exchange), and with_person when it goes to the team.
  - from ivy answered "When the software resolves a ticket, what should it record on the ticket and which status should it set?"
- **R21**: The software uses idempotency keys on every money call, derived from the ticket and the line, so a retry can never pay twice.
  - from sam answered "How do the client's systems fail, and what should the software do on retries or duplicate deliveries?"

## Behaviours this issue delivers
- A schedule.daily_summary at 18:00 or later Monday-Friday posts one summary to #support-desk; the same date delivered again with a new request_id does not post twice.
- A schedule delivery at 17:59, or on Saturday or Sunday, posts nothing and returns handled with a nothing-due summary.
- The summary counts tickets opened on that UTC date: received is all of them, closedWithoutTeam is those the software solved without first handing to a person, and withTeam is those currently with_person.
- Tickets handed to a person and later solved by software are not counted as closedWithoutTeam; waiting_on_customer tickets count only as received.
- The teamchat_post call uses channel '#support-desk', plain labelled counts for the date, and idempotency key summary:<date>; a working day with no tickets still posts zero counts.

## Tests to carry
- **friday_1800_posts_the_three_counts**: given A Friday virtual_now at 18:00 with three tickets opened that day: one solved by software, one with_person and one waiting_on_customer; when schedule.daily_summary runs; then one teamchat_post to #support-desk reports received 3, closed without team 1 and with team 1
- **before_1800_and_weekend_do_nothing**: given A Friday 17:59 schedule and a Saturday 18:00 schedule; when schedule.daily_summary runs; then no teamchat_post is made and the delivery is handled with a nothing-due summary
- **ticket_counts_exclude_person_solved_and_waiting_from_closed**: given A ticket opened today that first went with_person and was later solved by software, and a waiting_on_customer ticket; when the working-day summary runs; then neither is counted as closed without team; the waiting one is counted only in received
- **duplicate_schedule_same_day_posts_once**: given Two schedule.daily_summary deliveries on the same working date at 18:00 with different request ids; when both are handled; then only one teamchat_post to #support-desk is made and the second returns handled
- **zero_ticket_working_day_still_posts_zeros**: given A Monday 18:00 with no tickets in the ledger; when schedule.daily_summary runs; then one post reports 0 received, 0 closed without team and 0 with team

## Files
- src/summary.ts
- src/flow.ts
- src/ticket-flow.ts
- test/summary.test.ts
