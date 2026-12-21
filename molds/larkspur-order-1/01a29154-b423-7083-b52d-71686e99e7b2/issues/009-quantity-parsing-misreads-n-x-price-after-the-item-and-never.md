---
id: 9
title: "Quantity parsing misreads 'N x price' after the item and never caps at ordered quantity"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:13:35.835Z
closed_by_commit: 868fbe487f22e49aee33d83960a464e34ffc1e2d
closed_at: 2026-12-20T03:26:25.477Z
---

## What to fix
src/text.ts:86-102 checks the after-mention regex /\b[x×]\s*(\d{1,3})\b/ before the leading-count pattern, so for 'fish pie missing, 2 x 9.50' the mention is followed by ' 2 x 9.50' and the regex matches 'x 9', returning 9 units instead of the stated 2, over-refunding. It also returns the first mention's surrounding count, so '4 fish pies delivered, one was missing' can read 4 instead of 1. Additionally neither src/facts.ts:498-501 nor src/rules.ts:431-448 caps the remedied quantity at the order line's ordered qty. Parse the leading count around 'N x price' first and cap the remedied quantity at the matched line quantity.

## Rules behind it
- **R7**: Missing items are refunded to the card at the meal's price.

## What the verification found
- **R7** (not_met): Happy path is implemented: src/rules.ts:602-639 computes refund at order line price (qty default 1) and src/flow.ts:370-405 calls payments_refund with minor units. But src/rules.ts:611-617 holds for review whenever computed amount exceeds payments.remaining instead of capping to remaining (tests above-remaining-held and missing-amount-above-remaining assert the wrong behavior); whole-box non-delivery and unnamed/allergen reports produce no itemNames (src/facts.ts:461-503, src/rules.ts:558-579) and are handed off; summary-only orders with no lines never match subscription meals; quantity parsing and mandatory subscription/payments also block valid claims.
