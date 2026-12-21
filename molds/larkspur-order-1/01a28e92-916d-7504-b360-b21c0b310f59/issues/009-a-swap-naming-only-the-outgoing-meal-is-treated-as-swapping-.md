---
id: 9
title: "A swap naming only the outgoing meal is treated as swapping to that same meal"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: verify
created_at: 2026-12-19T15:13:33.141Z
closed_by_commit: 8dddf130528bd19b00b28a372264624ef4a6f1a3
closed_at: 2026-12-19T15:16:03.707Z
---

## What to fix
In src/intake.ts:862-863, `const source = marked.length > 0 ? marked : occurrences;` means that when the customer names a meal but no incoming target (e.g. 'Please swap my Lentil Stew' or 'Please swap my Pesto Pasta'), marked is empty and the outgoing meal itself becomes requestedMeals. If that meal contains a declared allergen the desk wrongly tells the customer it cannot swap that meal because of the allergen (flow.ts:1247-1262); if it is safe the desk calls subscription_swap with the same meal and marks the ticket solved (flow.ts:1233-1241), instead of asking which meal they want to swap to. Only use the fallback when the message contains no swap-direction wording, or ask for the target meal/offer safe options when only an outgoing meal is given.

## Rules behind it
- **R10**: Never swap a meal into one that contains an allergen the subscription declares, and if the only possible swap would contain one, refuse the swap and tell the customer.

## What the verification found
- **R10** (met): src/allergens.ts:14-54 classifies each requested meal as unsafe if any declared allergen matches (normalised exact match), unknown if allergens are absent while allergens are declared, else safe; src/flow.ts:1228-1267 calls assessSwap and for reason 'allergen' (or unknown) adds no swap command and sends the allergen-refusal reply naming the allergen ('...cannot swap that meal because it contains X. Your box was not changed.'). tests/allergens.test.ts allergen_exact_match_refuses_swap, unknown_target_allergens_are_not_assumed_safe, multiple_swaps_choose_safe_or_refuse_when_all_unsafe; flow.test.ts allergen_swap_refused_with_no_swap.
