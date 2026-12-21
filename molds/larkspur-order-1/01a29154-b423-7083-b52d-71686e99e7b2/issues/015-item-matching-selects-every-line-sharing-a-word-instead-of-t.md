---
id: 15
title: "Item matching selects every line sharing a word instead of the named meal"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:37:39.931Z
closed_by_commit: 47cb4a74afb9a430d19fd2dfb92ae29df292d969
closed_at: 2026-12-20T03:48:45.357Z
---

## What to fix
src/text.ts:76-107 lineMentioned matches a line on its first or last word as well as its full name, and src/facts.ts:644-648 keeps every order line that lineMentioned matches (only filtering generic names like 'meal'). If an order has two items sharing a word (for example 'fish pie' and 'chicken pie'), a ticket saying 'fish pie was missing' matches both via 'pie', and src/rules.ts:575-592 sums both unit prices into one refund/credit. The matcher should prefer an exact/full-name match or the single most specific fitting line, only fall back to a shorter word when exactly one line fits, and test multi-line menus with shared words.

## Rules behind it
- **R7**: Missing items are refunded to the card at the meal's price.

## What the verification found
- **R7** (not_met): Happy path: src/rules.ts:566-595 computes a refund at order-line unit price × stated qty (default 1, capped at ordered qty), src/rules.ts:695-701 plans a card refund and src/flow.ts:383-421 calls payments_refund in integer minor units. However src/text.ts:219-224 returns the first complaint-clause count for every item without checking the item, and src/facts.ts:678-687 uses it per item; src/facts.ts:644-648 keeps every line matched by loose first/last-word lineMentioned and src/rules.ts:575-592 sums all of them. Multi-item tickets and menus with shared name words therefore refund the wrong meal/qty.
