---
id: 6
title: "Spoiled photo complaints are card refunds, not credit"
status: closed
created_by: harness
run: 01a28850-1ffe-770c-9bbc-4559b1705bfc
order: larkspur-change-1
stage: plan (change)
created_at: 2026-12-18T09:20:15.260Z
closed_by_commit: afd7c4092b3037447960d691b101a9b966939349
closed_at: 2026-12-18T09:26:37.939Z
---

## What to build
Change the spoiled-item remedy with a photo from store credit to a card refund and remove the credit path for complaints.

In `src/desk.ts`, change `decideRemedy` so a `spoiled` complaint with `hasPhoto: true` returns `{ kind: "refund_card", amountMinor: mealPriceMinor, reason: "Spoiled item with photo: <mealName>" }`; without a photo it still returns `{ kind: "request_photo", amountMinor: 0, reason: "Spoiled item needs a photo: <mealName>" }`. Missing items are unchanged. Non-integer or non-positive prices still return `undefined`.

In `src/reply.ts`, replace the `spoiled_credit` variant of `ReplyOutcome` with `{ kind: "spoiled_refunded"; mealName: string; amountMinor: number }`. `composeReply` for it says warmly that the meal arrived spoiled, thanks the customer for the photo, and says the formatted amount has been refunded to their card; it ends with the existing sign-off. Keep `spoiled_photo_needed` unchanged, and remove the store-credit wording entirely.

In `src/flow.ts`, handle both missing and spoiled `refund_card` remedies through the one refund path: set `isMissing = kind === "missing_item"`; use the missing or spoiled reason and the corresponding `missing_refunded` or `spoiled_refunded` success reply; pass `missingItem: isMissing` to `dispatchPlan` so a spoiled refund is not subject to the missing-item €20 rule. Delete the spoiled `payments_issue_credit` dispatch so no missing or spoiled complaint can produce store credit. Keep the existing general €300 approval and final-sale/gift-card review in `approvalRequirements`; they still apply to spoiled card refunds. The amount is always the matched order line's recorded price in integer minor units, and the existing remaining-amount check and once-only execution stay.

Tool boundary: `src/flow.ts` calls `payments_refund` with exact fields `order_id`, `amount` (integer minor units), `reason`, and `idempotency_key`; it must not call `payments_issue_credit` for any spoiled or missing remedy. Approval still uses `teamchat_request_approval` with `channel`, `subject`, `amount` (minor units), `reason`, `idempotency_key`. Customer messages use `helpdesk_reply` with `ticket_id`, `text`, `idempotency_key`, and status uses `helpdesk_set_status` with `ticket_id`, `status`, `idempotency_key`. Send no unknown fields, and wrap each effect in `once(...)`.

Update the old store-credit assertions in `test/desk.test.ts`, `test/flow.test.ts` and `test/reply.test.ts` to the new card-refund rule; keep all unrelated tests passing.

## Rules behind it
- **R4** (client's spoiled-items): A spoiled item with a photo is refunded to the card for the meal instead of being credited, and without a photo the desk asks for one and moves no money.
  - from the change order: "spoiled items with a photo are refunded to the card instead of credited"

## Behaviours this issue delivers
- A spoiled item with a photo produces a card refund of exactly the meal's recorded minor-unit price, without a photo produces a photo request with amount 0, and a non-positive or non-integer price produces no remedy.
- A photo-backed spoiled refund of €20.01 or €299.99 is paid to the card without Aoife's missing-item approval, while a missing-item refund of €20.01 still requires approval.
- The general €300 review still applies to spoiled card refunds: €299.99 needs no approval, while €300.00 and €300.01 each require Aoife in #accounts before money moves.
- Without a photo the flow asks the customer for one, moves no money (no payments_refund and no payments_issue_credit), and leaves the ticket pending.
- With a photo the flow calls payments_refund once for the order at the meal's recorded price in minor units and never calls payments_issue_credit; the reply says the amount was refunded to the card and is signed 'The Larkspur Pantry team'.
- When a photo-backed refund needs approval, no payment occurs while the approval is pending; after approval, the card refund runs exactly once and the ticket is solved.

## Tests to carry
- **spoiled_photo_remedy_is_card_refund**: given A spoiled meal named Soup priced at 1599 minor units; when decideRemedy is called with hasPhoto true and with hasPhoto false; then With photo it returns refund_card amount 1599; without photo it returns request_photo amount 0; a zero price returns undefined.
- **spoiled_photo_refund_skips_missing_item_approval**: given approvalRequirements for a non-missing card refund of 2001 and 29999 minor units; when It is called with missingItem false; then Neither amount yields an approval requirement.
- **spoiled_photo_refund_keeps_300_review_boundary**: given A photo-backed spoiled refund with missingItem false; when approvalRequirements is called with 29999, 30000 and 30001; then 29999 returns none; 30000 and 30001 each return one #accounts requirement for aoife.
- **spoiled_photo_refunds_card_and_never_credits**: given A spoiled Soup priced at 2500 minor units with a photo, on an ordinary order; when The ticket is handled; then No approval is requested, payments_refund is called once with amount 2500, payments_issue_credit is never called, the reply mentions a card refund of €25.00 and the sign-off, and the ticket is solved.
- **spoiled_without_photo_moves_no_money**: given A spoiled Soup complaint with no photo; when The ticket is handled; then No payment or credit tool is called, the reply asks for a photo, and the ticket is pending.
- **spoiled_photo_pending_approval_waits_then_pays_once**: given A spoiled photo refund of 30000 minor units on an ordinary order; when The ticket is handled and later the approval webhook reports approved; then Before approval no payment is made and the ticket is pending; after approval payments_refund is called exactly once with amount 30000 and the ticket is solved.

## Files
- src/desk.ts
- src/reply.ts
- src/flow.ts
- test/desk.test.ts
- test/reply.test.ts
- test/flow.test.ts
