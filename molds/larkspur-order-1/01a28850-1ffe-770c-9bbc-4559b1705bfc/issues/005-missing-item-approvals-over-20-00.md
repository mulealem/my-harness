---
id: 5
title: "Missing-item approvals over €20.00"
status: closed
created_by: harness
run: 01a28850-1ffe-770c-9bbc-4559b1705bfc
order: larkspur-change-1
stage: plan (change)
created_at: 2026-12-18T09:20:15.197Z
closed_by_commit: e36616d22209a52745c388f0fc3c700abc3984a3
closed_at: 2026-12-18T09:24:37.880Z
---

## What to build
Make the missing-item threshold part of the pure approval decision and pass the complaint type from the flow.

In `src/desk.ts`, extend `approvalRequirements` input with optional `missingItem?: boolean`:

```ts
approvalRequirements(input: {
  customerId: string;
  action: ActionKind;
  amountMinor?: number;
  finalSale?: boolean;
  giftCard?: boolean;
  missingItem?: boolean;
}): ApprovalRequirement[]
```

Add the rule: when `action === "refund_card"`, `missingItem === true`, and integer `amountMinor > 2000`, Aoife is required in `#accounts` with a reason naming the missing-item €20 limit. Exactly 2000 does not trigger it. The existing general rule for `refund_card` at `amountMinor >= 30000` stays, as do the office rule and the final-sale/gift-card rule. `#accounts` must never appear twice: when several accounts reasons apply, emit one `#accounts`/`aoife` requirement with the reasons combined, after any `#office-orders` requirement. `store_credit` is not subject to the missing-item €20 rule. Omitted `missingItem` means false, preserving existing callers.

In `src/flow.ts`, add `missingItem?: boolean` to `dispatchPlan`'s input and pass it to `approvalRequirements`. In the missing-item branch only, pass `missingItem: true`; all change actions, credits and spoiled-item handling pass false or omit it. Keep the existing sequence: compute requirements before executing the plan; if any exist, request each approval, save the pending action, reply that approval is awaited and set the ticket pending, with no payment. On an approved webhook run the saved plan once; on rejection move no money.

The meal amount comes only from the matched order line's recorded price as an integer in minor units, never from the customer's text. Sending an approval uses the client tool `teamchat_request_approval` with exact fields `channel` (`#accounts`), `subject` (the canonical ticket id), `amount` (the refund amount in integer minor units), `reason`, and `idempotency_key`, and no unknown fields. Moving money uses `payments_refund` with exact fields `order_id`, `amount` (integer minor units), `reason`, and `idempotency_key`, and no unknown fields. Replies and status use `helpdesk_reply` (`ticket_id`, `text`, `idempotency_key`) and `helpdesk_set_status` (`ticket_id`, `status`, `idempotency_key`) only. All effects stay wrapped in `once(...)`.

Update `test/desk.test.ts` and `test/flow.test.ts`; existing threshold tests for €300 remain and pass unchanged.

## Rules behind it
- **R3** (client's missing-items): A missing item is refunded to the card at the meal's price, and refunds for missing items over €20 need Aoife's approval in #accounts.
  - from the change order: "refunds for missing items over €20 need Aoife's approval in #accounts (no approval was needed below €300 before)"

## Behaviours this issue delivers
- A missing-item card refund of €20.00 (2000 minor units) needs no Aoife approval; one of €20.01 (2001 minor units) requires Aoife in #accounts.
- The new rule is specific to missing items: a non-missing card refund of €20.01 or €299.99 still needs no Aoife approval under this rule, while a missing-item refund of €20.01 does.
- The existing €300 rule is preserved without duplication: a non-missing refund of €299.99 needs no approval, a non-missing refund of €300.00 or €300.01 needs one #accounts requirement, and a missing-item refund of €300.00 also yields exactly one #accounts requirement.
- When a missing-item refund needs approval, the flow calls teamchat_request_approval once in #accounts with the ticket as subject and the meal price in minor units, calls no payments_refund, and leaves the ticket pending and deferred.
- After approval, the flow calls payments_refund once for the order with exactly the meal's recorded line price in minor units, regardless of any amount the customer mentioned, then replies and solves the ticket.
- When no approval is needed (€20.00 or less), the card refund is made immediately without an approval request; if the matched line has no positive integer price, no money moves and the ticket is left pending.

## Tests to carry
- **missing_item_approval_boundary_at_twenty_euro**: given A missing-item card refund for customer cust-1; when approvalRequirements is called with amountMinor 2000 and with 2001; then 2000 returns no requirement; 2001 returns one #accounts requirement for aoife.
- **missing_item_rule_does_not_apply_to_other_refunds**: given A card refund that is not a missing item; when approvalRequirements is called with amountMinor 2001 and 29999; then Neither returns a requirement.
- **accounts_requirement_not_duplicated_at_300**: given A missing-item card refund; when approvalRequirements is called with amountMinor 29999, 30000 and 30001; then Each returns exactly one #accounts requirement for aoife; 30000 and 30001 cite the general €300 rule as well, with no second #accounts entry.
- **missing_refund_waits_for_approval**: given A missing meal whose recorded price is 2001 minor units; when The ticket is handled; then teamchat_request_approval is called once with channel #accounts, subject equal to the ticket id and amount 2001; payments_refund is not called and the ticket is pending.
- **approved_missing_refund_pays_recorded_price**: given A pending missing-item refund of 2500 minor units for order O1, and the customer's message mentions 10.00; when The approval.decided webhook reports approved; then payments_refund is called exactly once for O1 with amount 2500, the ticket is replied to and solved, and no other money tool is called.
- **missing_at_twenty_refunds_without_approval**: given A missing meal whose recorded price is 2000 minor units; when The ticket is handled; then No approval is requested; payments_refund is called once with amount 2000 and the ticket is solved.

## Files
- src/desk.ts
- src/flow.ts
- test/desk.test.ts
- test/flow.test.ts
