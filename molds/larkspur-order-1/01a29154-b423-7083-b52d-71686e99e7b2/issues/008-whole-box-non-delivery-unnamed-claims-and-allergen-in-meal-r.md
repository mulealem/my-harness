---
id: 8
title: "Whole-box non-delivery, unnamed claims and allergen-in-meal reports are not remedied"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:13:35.789Z
closed_by_commit: f687058ae4d158a0600db01a7df1c915f9112df8
closed_at: 2026-12-20T03:24:04.685Z
---

## What to fix
src/facts.ts:461-503 matches text only against order.lines names; src/rules.ts:558-579 then errors 'no item named in complaint' and returns hold-for-review. Consequently: (1) 'whole box never arrived'/'nothing arrived' is never refunded as a full-order failure (order total including lines/fees, subject to the same approvals); (2) 'refund the whole box, a meal was missing' is not treated as an item-price claim; (3) a declared-allergen report such as 'a meal with nuts' is classified unknown unless the text also contains missing/spoiled keywords, so the allergen fallback in matchComplaintItems is effectively unreachable; (4) an unnamed 'a meal was missing' does not pick a single fitting line; (5) a summary-only order with no lines never matches subscription meals even though priceForItem has a subscription-meal fallback. Classify these claims as item or full-order remedies accordingly, using the fitting line/meal price or order total and existing approval routing.

## Rules behind it
- **R7**: Missing items are refunded to the card at the meal's price.

## What the verification found
- **R7** (not_met): Happy path is implemented: src/rules.ts:602-639 computes refund at order line price (qty default 1) and src/flow.ts:370-405 calls payments_refund with minor units. But src/rules.ts:611-617 holds for review whenever computed amount exceeds payments.remaining instead of capping to remaining (tests above-remaining-held and missing-amount-above-remaining assert the wrong behavior); whole-box non-delivery and unnamed/allergen reports produce no itemNames (src/facts.ts:461-503, src/rules.ts:558-579) and are handed off; summary-only orders with no lines never match subscription meals; quantity parsing and mandatory subscription/payments also block valid claims.
