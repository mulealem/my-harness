---
id: 8
title: "World client never retries transient outages; a brief 5xx can reject or stall a valid ticket"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: verify
created_at: 2026-12-19T15:13:33.131Z
closed_by_commit: cdd0e40cb2d3609f407efba3eb74d5d8fbef258e
closed_at: 2026-12-19T15:15:04.481Z
---

## What to fix
src/world.ts:119 defaults retries to `this.opts.retries ?? 0` and src/server.ts:37 constructs `new World({ url, token })` without setting retries, so the retry loop in World.call runs exactly once and unwrapWorldAnswer's plain 'unavailable' error (world.ts:39-42) is thrown straight out. handleTicketCreated catches any getTicket error and answers `rejected` ('Could not load the ticket', flow.ts:776-781) for a valid ticket.created; getCutoffs/getSubscription failures similarly hand off or degrade instead of retrying. AGENTS.md requires a short 5xx outage to be retried by the world client with the same idempotency key. Default the World retry count to at least one (or retry transient/unavailable errors in call), and answer a valid delivery as handled/pending rather than rejected when a read still fails.

## Rules behind it
- **R1**: Packing cutoffs in Irish time are Sunday 18:00 for Tuesday boxes, Tuesday 18:00 for Thursday boxes, and Thursday 18:00 for Saturday boxes.
- **R10**: Never swap a meal into one that contains an allergen the subscription declares, and if the only possible swap would contain one, refuse the swap and tell the customer.

## What the verification found
- **R1** (met): src/rules.ts:121-159 parseCutoffTable/cutoffInstantFor maps each delivery weekday to its cutoff day/time in table.tz (Europe/Dublin) with DST-safe conversion (rules.ts:89-110); src/flow.ts:1129-1148 reads kitchen_get_cutoffs (not a hard-coded table) and hands off if unreadable. tests/rules.test.ts cutoff_boundaries_for_all_three_delivery_days and dublin_summer_time_cutoff_uses_instant verify Sun 18:00/Tue 18:00/Thu 18:00.
- **R10** (met): src/allergens.ts:14-54 classifies each requested meal as unsafe if any declared allergen matches (normalised exact match), unknown if allergens are absent while allergens are declared, else safe; src/flow.ts:1228-1267 calls assessSwap and for reason 'allergen' (or unknown) adds no swap command and sends the allergen-refusal reply naming the allergen ('...cannot swap that meal because it contains X. Your box was not changed.'). tests/allergens.test.ts allergen_exact_match_refuses_swap, unknown_target_allergens_are_not_assumed_safe, multiple_swaps_choose_safe_or_refuse_when_all_unsafe; flow.test.ts allergen_swap_refused_with_no_swap.
