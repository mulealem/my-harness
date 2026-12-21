---
id: 14
title: "Complaint quantity is taken from another item's count"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:37:39.887Z
closed_by_commit: 707f34851b89282f8c086625b102ee265a7c1bad
closed_at: 2026-12-20T03:47:30.317Z
---

## What to fix
src/text.ts:219-224 scans every clause containing a complaint keyword and returns the count near the first such keyword without checking that the clause or count concerns the item being priced. src/facts.ts:678-687 calls this separately for each matched item. For 'two fish pies and one office lunch were missing', both fish pie and office lunch are assigned quantity 1 (from 'one office lunch'), so a 12.50 fish pie and 9.50 lunch refund 22.00 instead of 34.50; in 'one fish pie and two office lunches were missing' the fish pie is assigned 2. The count must be associated with the specific item mention/clause (or the customer's stated total), with unspecified items defaulting to one unit, and tests should cover multi-item tickets with differing counts.

## Rules behind it
- **R7**: Missing items are refunded to the card at the meal's price.

## What the verification found
- **R7** (not_met): Happy path: src/rules.ts:566-595 computes a refund at order-line unit price × stated qty (default 1, capped at ordered qty), src/rules.ts:695-701 plans a card refund and src/flow.ts:383-421 calls payments_refund in integer minor units. However src/text.ts:219-224 returns the first complaint-clause count for every item without checking the item, and src/facts.ts:678-687 uses it per item; src/facts.ts:644-648 keeps every line matched by loose first/last-word lineMentioned and src/rules.ts:575-592 sums all of them. Multi-item tickets and menus with shared name words therefore refund the wrong meal/qty.
