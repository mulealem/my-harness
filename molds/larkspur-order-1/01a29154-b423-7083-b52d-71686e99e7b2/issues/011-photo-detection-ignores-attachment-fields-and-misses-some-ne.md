---
id: 11
title: "Photo detection ignores attachment fields and misses some negative wording"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:13:35.861Z
closed_by_commit: 5427170f789a01cdafeb3c9228739b99ac0b9824
closed_at: 2026-12-20T03:29:59.331Z
---

## What to fix
src/facts.ts:142-162 toTicketRecord never reads an attachments/attachment/photo field, and photo comes only from text (src/text.ts:34-43) or the intent flag (src/facts.ts:909-915). A spoiled-item ticket that carries a photo only as an attachment field without saying 'photo attached' in the text would be asked for a photo again with no money moved. Treat a non-empty attachments/images/photo field as a provided photo unless negative wording says otherwise, and extend the negative regex to phrases like 'didn't attach a photo' even when positive wording also appears.

## Rules behind it
- **R8**: Spoiled items get store credit for the meal only when a photo is provided.
- **R9**: For a spoiled item without a photo, ask the customer for a photo and move no money.

## What the verification found
- **R8** (met): src/rules.ts:602-605 returns ask-for-photo when kind is spoiled and no photo; with a photo src/rules.ts:627-632 plans a store-credit remedy at the meal's price (one unit default) and src/flow.ts:408-423 calls payments_issue_credit with minor units and signed reply, with no approval gate for ordinary credits (src/rules.ts:278-309), matching Aoife's rule. Photo is detected from text in src/facts.ts:909-915 / src/text.ts:34-43 ('photo attached', 'with a photo', etc.) with negative wording overriding. (Shared over-remaining cap defect noted under R7; attachment-field gap noted in problems.)
- **R9** (met): src/rules.ts:603-604 returns ask-for-photo for spoiled without photo; src/flow.ts:636-646 sends composeReply({kind:'ask-for-photo'}) ('Could you send us a photo of the spoiled item?...' in src/replies.ts:157-159), sets ticket pending and makes no payments/credit call; test spoiled-needs-photo verifies no money and signed reply.
