---
id: 7
title: "Computed refunds/credits above remaining are handed off instead of capped to remaining"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:13:35.773Z
closed_by_commit: 4a2ce94cbd4ed1ad1b797b13df5647502e701592
closed_at: 2026-12-20T03:20:25.948Z
---

## What to fix
src/rules.ts:611-617 returns hold-for-review whenever the computed amount exceeds payments.remaining, and src/flow.ts:372-383 opens the ticket on exceeds_remaining. The required behaviour is to cap the movement at remaining when remaining is positive (e.g. €4.00 remaining on a €6.00 missing item refunds €4.00), and to leave the ticket for a person only when remaining is zero. Cap amountMinor to remaining before computing approval needs/moving money (for both missing-item card refunds and spoiled-item store credits) instead of refusing the whole remedy; update the tests that currently assert the hand-off behaviour.

## Rules behind it
- **R7**: Missing items are refunded to the card at the meal's price.
- **R8**: Spoiled items get store credit for the meal only when a photo is provided.

## What the verification found
- **R7** (not_met): Happy path is implemented: src/rules.ts:602-639 computes refund at order line price (qty default 1) and src/flow.ts:370-405 calls payments_refund with minor units. But src/rules.ts:611-617 holds for review whenever computed amount exceeds payments.remaining instead of capping to remaining (tests above-remaining-held and missing-amount-above-remaining assert the wrong behavior); whole-box non-delivery and unnamed/allergen reports produce no itemNames (src/facts.ts:461-503, src/rules.ts:558-579) and are handed off; summary-only orders with no lines never match subscription meals; quantity parsing and mandatory subscription/payments also block valid claims.
- **R8** (met): src/rules.ts:602-605 returns ask-for-photo when kind is spoiled and no photo; with a photo src/rules.ts:627-632 plans a store-credit remedy at the meal's price (one unit default) and src/flow.ts:408-423 calls payments_issue_credit with minor units and signed reply, with no approval gate for ordinary credits (src/rules.ts:278-309), matching Aoife's rule. Photo is detected from text in src/facts.ts:909-915 / src/text.ts:34-43 ('photo attached', 'with a photo', etc.) with negative wording overriding. (Shared over-remaining cap defect noted under R7; attachment-field gap noted in problems.)
