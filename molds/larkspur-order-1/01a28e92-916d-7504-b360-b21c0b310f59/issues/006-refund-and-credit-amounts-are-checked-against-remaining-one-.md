---
id: 6
title: "Refund and credit amounts are checked against remaining one at a time, allowing partial money movement"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: verify
created_at: 2026-12-19T15:01:11.302Z
closed_by_commit: f691e66cfb26cd5201e3c06bfdee978358f9d4b2
closed_at: 2026-12-19T15:08:12.627Z
---

## What to fix
src/effects.ts:284-302 and 314-332 each read payments_get remaining immediately before their own call, while src/flow.ts:1317-1332, 402-454 executes commands sequentially (refund then credit). If a ticket's combined missing-item refund plus spoiled-item credit exceeds the order's remaining balance but the first movement alone fits, the first refund/credit is executed and the second is then refused with exceeds_remaining, leaving money moved before a handoff. Read payments_get once and validate refundMinor + creditMinor (and each movement) against remaining before requesting approval or executing any command; if the total exceeds remaining, move no money and hand off/ask instead.

## Rules behind it
- **R6**: Missing items are refunded to the card the order was paid with at the meal's price.
- **R7**: Spoiled items get store credit for the meal only when the customer provides a photo, and without a photo the desk asks for one and moves no money.

## What the verification found
- **R6** (met): src/claims.ts:144-148 planClaims adds priceMinor * qty as a 'card-refund' remedy for each missing line (no credit); src/flow.ts:1317-1324 pushes a single refund command for the missing total using order.id and executes it through effects.refund -> payments_refund (card, minor units) at src/flow.ts:421-428 and src/effects.ts:275-303; src/intake.ts:604-627 buildClaimLines resolves the named order line (by id or name) and converts price via toClaimLine/moneyToMinor; src/intake.ts:982-996 handles quantities. Tests missing_item_is_card_refund_without_photo and missing_item_is_card_refund_without_photo / non_office_refund_below_threshold_is_immediate pass.
- **R7** (met): src/claims.ts:136-138: if any spoiled entry has photoProvided !== true, planClaims returns askPhoto=true with refundMinor=0 and creditMinor=0; src/flow.ts:1271-1289 sends renderReply({type:'photo-request'}), sets status pending and returns without any payment call; src/intake.ts:499-520 resolvePhotoProvided only counts a concrete attachment field or an image URL/base64 in text, not the words 'I have a photo' (tested photo_requires_real_attachment_or_image_url); with a photo src/claims.ts:149-152 creates store-credit and src/flow.ts:1325-1332 executes payments_issue_credit (src/effects.ts:305-333), never card refund. Tests spoiled_photo_is_credit_never_card_refund, spoiled_without_photo_holds_the_whole_ticket and spoiled_without_photo_asks_then_followup_photo_credits_once pass.
