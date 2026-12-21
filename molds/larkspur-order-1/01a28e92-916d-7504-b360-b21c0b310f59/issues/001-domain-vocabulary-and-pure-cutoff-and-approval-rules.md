---
id: 1
title: "Domain vocabulary and pure cutoff and approval rules"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: plan
created_at: 2026-12-19T14:36:57.674Z
closed_by_commit: 2604cd3ba9b09a6ff5b9866cb6e309da15beb1e3
closed_at: 2026-12-19T14:41:59.047Z
---

## What to build
Create `src/domain.ts` and `src/rules.ts` with no world or journal calls.

`src/domain.ts` is the shared vocabulary for every later issue. Export: `CutoffTable {cutoffs: Record<string,string>; tz: string}`; `ChangeKind = "skip"|"pause"|"cancel"|"address"|"swap"`; `ChangeTiming {appliesTo:"current"|"following-week"; deliveryDate:string; week:string; cutoffAt:string}`; `ClaimLine {name:string; priceMinor:number; qty:number}`; `MealOption {name:string; allergens:string[]|null}`; `ApprovalChannel = "#accounts"|"#office-orders"`; `ApprovalRequirement {channel:ApprovalChannel; approver:"aoife"|"tomas"; amountMinor:number; reason:string; requirementKey:string}`; and record types for `Ticket`, `Order`, `Subscription`, `PaymentState`, `ApprovalState`, plus constants `ACCOUNTS_REFUND_THRESHOLD_MINOR = 30_000`, `SUPPORTED_DAYS = ["tue","thu","sat"]`, `OFFICE_PREFIX = "office-"`, and `SIGN_OFF = "The Larkspur Pantry team"`. Only fields actually needed by later modules belong here.

`src/rules.ts` exports:
- `parseCutoffTable(raw: unknown): CutoffTable | undefined` reads only `{cutoffs, tz}` from `kitchen_get_cutoffs`; keys are normalised lower-case day abbreviations and values are `<day> HH:MM`.
- `changeTiming(input: {deliveryDate:string; now:Date; table:CutoffTable}): ChangeTiming` compares the current wall clock in `table.tz` (Europe/Dublin) with the cutoff for the delivery date's weekday. It returns `current` when `now <= cutoff`, and `following-week` with `deliveryDate + 7 calendar days` and that date's ISO week when `now > cutoff`. `cutoffAt` is the cutoff instant. It must never read the public policy page or contain a 48-hour calculation.
- `nextDeliveryDate(now:Date, deliveryDay:string, table:CutoffTable): ChangeTiming` finds the next local date on that weekday and applies `changeTiming`.
- `weekOf(localDate:string): string` returns the Monday-based ISO week `YYYY-Www` for a local date, and `nextDeliveryDate`/`changeTiming` use it.
- `isOfficeCustomer(customerId:string): boolean` is `customerId.startsWith("office-")` (case-sensitive).
- `planApprovals(input: {customerId:string; refundMinor:number; creditMinor:number; changes:boolean}): ApprovalRequirement[]`. `money = refundMinor + creditMinor`.
  * If the customer is office and (`changes` or `money > 0`), require `#office-orders`, approver `tomas`, amount `money` (0 for a change with no money).
  * If `refundMinor >= 30_000` or `creditMinor > 0`, require `#accounts`, approver `aoife`, amount `money`. Store credit has no amount threshold: any credit of at least 1 minor unit is reviewed in `#accounts`. Refunds below 30,000 with no credit do not need `#accounts`.
  * Return at most one requirement per channel, office first, with a stable `requirementKey` such as `accounts` or `office-orders`. The refund threshold is compared with the ticket's aggregate refund total supplied by the caller, never a per-line amount.

`changeTiming`, `weekOf` and `planApprovals` are pure and receive `now`; no `Date.now()`. Tests use a fake table shaped like the kitchen response and never consult policy text.

## Rules behind it
- **R1**: Packing cutoffs in Irish time are Sunday 18:00 for Tuesday boxes, Tuesday 18:00 for Thursday boxes, and Thursday 18:00 for Saturday boxes.
  - from declan answered "What is the weekly packing report, and what must it contain, for which week, and when and where should it be filed?"
- **R2**: A box change requested after its delivery day's packing cutoff applies to the following week.
  - from declan answered "What is the weekly packing report, and what must it contain, for which week, and when and where should it be filed?"
- **R3**: The 'Changing your box' page's 48-hour rule is out of date and must not be used.
  - from declan answered "What is the weekly packing report, and what must it contain, for which week, and when and where should it be filed?"
- **R4**: Refunds of €300.00 or more need Aoife's approval in #accounts before any money moves, while refunds below €300.00 do not need her approval.
  - from aoife answered "What is the approval limit for refunds and credits, and who approves above it?"
- **R8**: Office customers are those whose customer ids start with 'office-', and any refund or change on an office order needs Tomás's approval in #office-orders first.
  - from tomas answered "What is special about office customer accounts and how should their tickets be handled?"

## Behaviours this issue delivers
- A Tuesday delivery accepts a change at Sunday 17:59 and Sunday 18:00 Irish time as current, and sends Sunday 18:00:01 to the following week; Thursday and Saturday use Tuesday 18:00 and Thursday 18:00 the same way.
- The comparison uses the supplied Europe/Dublin time zone, so in summer a Sunday 18:00 cutoff is 17:00Z: 16:59:59Z and 17:00:00Z are on time and 17:00:01Z is late.
- A late change keeps the same delivery weekday seven calendar days later: a late Tuesday 6 January box becomes Tuesday 13 January, week 2026-W03, and the code contains no 48-hour rule.
- Office status is true only for ids beginning with the literal `office-`; `office`, `Office-1` and `staff-office-1` are not office customers.
- A card refund of 29,999 minor units needs no accounts approval, while 30,000 and 30,001 minor units each need one `#accounts` approval for the exact amount.
- Any store credit of at least 1 minor unit needs `#accounts`; an office refund below 30,000 needs only `#office-orders`, and an office refund at or above 30,000 plus any credit returns exactly two requirements, office first, each for the combined refund-plus-credit amount.

## Tests to carry
- **cutoff_boundaries_for_all_three_delivery_days**: given the kitchen table tue=sun 18:00, thu=tue 18:00, sat=thu 18:00 in Europe/Dublin; when changeTiming is called for each delivery date at 17:59, 18:00 and 18:01 local time on its cutoff day; then 17:59 and 18:00 return current; 18:01 returns following-week with the same weekday date plus seven days
- **dublin_summer_time_cutoff_uses_instant**: given a Tuesday delivery and a Sunday cutoff of 18:00 Europe/Dublin in July; when now is 16:59:59Z, 17:00:00Z and 17:00:01Z; then the first two are current and the last is following-week
- **following_week_keeps_weekday_and_iso_week**: given a Tuesday 6 January 2026 delivery and a late Sunday request; when changeTiming returns; then effective deliveryDate is 2026-01-13 and week is 2026-W03
- **saturday_box_is_not_governed_by_48_hours**: given a Saturday delivery at 10:00 and the kitchen Thursday 18:00 cutoff; when a change is requested at Thursday 17:59, less than 48 hours before delivery; then it is current, not following-week
- **office_prefix_is_exact**: given ids office-17, office, Office-1 and staff-office-1; when isOfficeCustomer is called; then only office-17 is an office customer
- **refund_approval_threshold_boundary**: given a non-office customer with no credit and no change; when planApprovals is called for 29,999, 30,000 and 30,001 minor units of refund; then 29,999 returns no requirements; 30,000 and 30,001 each return one #accounts requirement for that exact amount
- **credit_always_needs_accounts_review**: given a non-office customer; when planApprovals is called with creditMinor 1 and separately with 30,000; then both return one #accounts requirement and no threshold exception exists for credit
- **office_change_and_combined_money_requirements**: given an office customer; when planApprovals is called for a change only, and separately for a refund of 30,000 plus credit of 5,000; then the change returns one #office-orders requirement for amount 0; the combined case returns #office-orders then #accounts, each for 35,000, with one requirement per channel

## Files
- src/domain.ts
- src/rules.ts
- test/rules.test.ts
