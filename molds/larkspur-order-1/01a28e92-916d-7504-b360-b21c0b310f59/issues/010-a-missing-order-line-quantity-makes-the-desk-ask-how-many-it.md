---
id: 10
title: "A missing order-line quantity makes the desk ask how many items instead of defaulting to one"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: verify
created_at: 2026-12-19T15:13:33.162Z
closed_by_commit: 1dee16fef6259fbd61e6d705922364ce07b94be1
closed_at: 2026-12-19T15:16:54.495Z
---

## What to fix
extractLines only sets qty when readInteger finds it (src/intake.ts:574-584); effectiveQuantity returns undefined when neither the message nor the line states a quantity (intake.ts:763-774) and buildItem records the claim but sets quantityMissing (intake.ts:1078-1103), so flow.ts:1097-1124 replies 'Could you let us know how many of the affected item you received?' and moves no money. Order lines may omit optional fields; buildClaimLines already defaults qty to 1 (flow.ts:701). Default a line with no qty field to 1 so a plainly stated missing/spoiled item claim is still refunded/credited per R6/R7 rather than stalled.

## Rules behind it
- **R6**: Missing items are refunded to the card the order was paid with at the meal's price.
- **R7**: Spoiled items get store credit for the meal only when the customer provides a photo, and without a photo the desk asks for one and moves no money.

## What the verification found
- **R6** (met): src/claims.ts:144-148 turns each missing line into refundMinor = priceMinor*qty (card-refund) and src/money.ts:53-74 moneyToMinor parses both '12.50' major strings and 5900 minor integers; src/flow.ts:1491-1498 queues payments_refund for the order (card it was paid with) and src/effects.ts:275-307 sends order_id/amount(minor)/reason/idempotency_key with remaining check. tests/claims.test.ts claim_amount_parses_major_price_and_multiplies_quantity, missing_item_is_card_refund_without_photo; flow.test.ts non_office_refund_below_threshold_is_immediate.
- **R7** (met): src/claims.ts:136-138 returns askPhoto with refundMinor=0/creditMinor=0 whenever a spoiled line lacks photoProvided===true; src/flow.ts:1410-1428 replies with the photo request, sets pending and moves no money; spoiled items with a photo become store credit only (claims.ts:149-153, flow.ts:1499-1506 payments_issue_credit) and photo requires a real attachment or image URL (intake.ts:462-520). tests/claims.test.ts spoiled_photo_is_credit_never_card_refund, spoiled_without_photo_holds_the_whole_ticket; flow.test.ts spoiled_without_photo_asks_then_followup_photo_credits_once, photo_claim_without_photo_asks_and_moves_nothing.
