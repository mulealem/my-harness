---
id: 4
title: "Thursday cutoff moved to Tuesday 12:00"
status: closed
created_by: harness
run: 01a28850-1ffe-770c-9bbc-4559b1705bfc
order: larkspur-change-1
stage: plan (change)
created_at: 2026-12-18T09:20:15.150Z
closed_by_commit: 3f3fbf014a028b7c67b2f8dab900638fa5fac94d
closed_at: 2026-12-18T09:22:40.140Z
---

## What to build
Apply the change order's Thursday cutoff without discarding the kitchen's current table or time zone.

Create `src/cutoff-policy.ts` (pure, no I/O) with this exact contract:

```ts
import type { CutoffRule, CutoffTable } from "./desk.js";
export const CURRENT_THURSDAY_CUTOFF: Readonly<CutoffRule> = Object.freeze({
  deliveryDay: "thursday", localDay: "tuesday", localTime: "12:00",
});
export function applyCutoffChange(table: CutoffTable | undefined): CutoffTable | undefined;
```

`applyCutoffChange` returns `undefined` when `table` is missing or its `timeZone` is not a non-empty string, so the caller leaves changes pending rather than guessing a zone. Otherwise it returns a new table with the same `timeZone`, every input rule whose `deliveryDay` is not `"thursday"` copied unchanged (so Tuesday/Sunday 18:00 and Saturday/Thursday 18:00 remain whatever the kitchen returned), and exactly one `CURRENT_THURSDAY_CUTOFF` rule. It never mutates its input and never calls `policy_list` or `policy_read`.

In `src/flow.ts`, after the existing `buildCutoffTable(await effects.getCutoffs(deps))`, pass the result through `applyCutoffChange` and give that table to `decideTiming`. No other timing logic changes: `decideTiming` already treats a change as open only while `now < cutoffAt` and otherwise adds seven local calendar days. This makes the Thursday rule come from the change order even when `kitchen_get_cutoffs` still reports the old Tuesday 18:00 entry, while the kitchen time zone stays authoritative. If the table is unusable, `timing` is `undefined` and the existing pending/no-effect path handles it.

Tool boundary: `src/flow.ts` reads the table only through the existing `effects.getCutoffs`, which calls the client tool `kitchen_get_cutoffs` with no fields (`{}`) and no unknown fields. Do not add or alter any other client tool call in this issue; all money remains in integer minor units.

Update the outdated Thursday-18:00 expectations in `test/desk.test.ts` and `test/flow.test.ts`; keep all unrelated tests passing and never weaken them.

## Rules behind it
- **R1** (client's cutoffs): Tuesday boxes close at Sunday 18:00 Irish time, Thursday boxes close Tuesday 12:00 Irish time, and Saturday boxes close Thursday 18:00 Irish time, and a change made after the cutoff applies to the following week.
  - from the change order: "Thursday's packing cutoff moves to Tuesday 12:00"

## Behaviours this issue delivers
- Given the kitchen table still has Thursday closing Tuesday 18:00, the applied table has Tuesday boxes closing Sunday 18:00, Thursday boxes closing Tuesday 12:00 and Saturday boxes closing Thursday 18:00, in the kitchen's time zone.
- A Thursday box is before the cutoff at Tuesday 11:59:59 Irish time and after the cutoff at exactly Tuesday 12:00:00 Irish time.
- A Thursday change made at 11:59:59 keeps the delivery date as its effective box date; one made at exactly 12:00:00 gets the delivery's local date plus 7 calendar days (for example Thursday 24 December to Thursday 31 December).
- Tuesday boxes remain open at Sunday 17:59:59 and closed at exactly Sunday 18:00:00, and Saturday boxes remain open at Thursday 17:59:59 and closed at exactly Thursday 18:00:00, all in the kitchen time zone.
- In Irish summer time the Thursday cutoff resolves to 11:00 UTC: a change at 10:59:59Z is open and one at exactly 11:00:00Z is closed, so the decision follows the IANA zone rather than a fixed offset.
- When `kitchen_get_cutoffs` returns no usable table or time zone, timing is undefined, the ticket is left pending, and no change effect is called; when it returns a stale Thursday 18:00 rule, the flow still uses Tuesday 12:00.

## Tests to carry
- **cutoff_policy_replaces_only_thursday**: given A Dublin cutoff table with Tuesday/Sunday 18:00, Thursday/Tuesday 18:00 and Saturday/Thursday 18:00; when applyCutoffChange is called; then It returns a new table with the same time zone, Tuesday and Saturday rules unchanged, and a single Thursday rule of Tuesday 12:00; the input is not mutated.
- **thursday_twelve_oclock_boundary**: given The applied table and a Thursday box delivered 2026-12-24T12:00:00 in Europe/Dublin; when decideTiming is called at 2026-12-22T11:59:59Z and at 2026-12-22T12:00:00Z; then The first is before cutoff with effective date 2026-12-24; the second is after cutoff with effective date 2026-12-31.
- **thursday_cutoff_uses_summer_time**: given The applied table and a Thursday box delivered 2026-06-25T12:00:00 in Europe/Dublin; when decideTiming is called at 2026-06-23T10:59:59Z and 2026-06-23T11:00:00Z; then The first is open and the second is closed.
- **flow_uses_new_thursday_cutoff_over_stale_tool_value**: given The world's kitchen_get_cutoffs reports Thursday closing Tuesday 18:00, and a skip ticket is for a Thursday box; when The ticket arrives at Tuesday 13:00 Irish time (after 12:00 but before 18:00); then The change is treated as after cutoff and targets the following week's box, not the current one.
- **unusable_cutoff_table_leaves_change_pending**: given kitchen_get_cutoffs returns no usable table or an empty time zone; when A skip ticket arrives; then No subscription effect is called, no reply claims the skip was applied, and the ticket is left pending.

## Files
- src/cutoff-policy.ts
- src/flow.ts
- test/cutoff-policy.test.ts
- test/flow.test.ts
