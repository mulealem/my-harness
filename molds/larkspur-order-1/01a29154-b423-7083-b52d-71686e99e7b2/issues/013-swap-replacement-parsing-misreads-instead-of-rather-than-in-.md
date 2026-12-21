---
id: 13
title: "Swap replacement parsing misreads 'instead of'/'rather than'/'in place of' phrasing and fails to refuse an allergen replacement"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:37:39.860Z
closed_by_commit: 5b6c28a7641f1d9dd282df04bdbb04a56d7b3ed4
closed_at: 2026-12-20T03:45:36.533Z
---

## What to fix
src/facts.ts:769-810 matchSwapCandidates uses SWAP_CONNECTOR_PATTERN with alternatives for/to/with/into/in(?=\s)/in place of/instead of and takes the text after the first match. For 'please swap mac and cheese instead of veggie stew' with dairy declared, it extracts only 'veggie stew' (the current meal) as the candidate, so src/rules.ts:725-732 finds a safe candidate and calls subscription_swap('veggie stew') instead of refusing; for 'swap mac and cheese in place of veggie stew', 'in(?=\s)' wins over 'in place of' and does the same. The requested replacement should be identified from the correct side of the phrase (the meal before 'instead of'/'rather than'/'in place of', or after 'swap X for/to Y'), the meal being removed must not be treated as a replacement candidate, and when the only requested replacement contains a declared allergen the product must refuse and tell the customer. Add tests for these phrasings.

## Rules behind it
- **R5**: If the only requested swap would contain a declared allergen, refuse the swap and tell the customer.

## What the verification found
- **R5** (not_met): src/facts.ts:769-810 matchSwapCandidates finds the first connector after a swap verb and takes everything after it. The connector pattern (line 770) matches 'to'/'with' and 'in(?=\s)' before longer 'in place of', and handles 'instead of' by taking the text after it. For 'please swap mac and cheese instead of veggie stew' (dairy declared) the candidates become veggie stew (the current meal), src/rules.ts:725-731 sees a safe candidate and src/rules.ts:732 swaps to veggie stew instead of refusing; 'swap mac and cheese in place of veggie stew' is split on 'in' the same way.
