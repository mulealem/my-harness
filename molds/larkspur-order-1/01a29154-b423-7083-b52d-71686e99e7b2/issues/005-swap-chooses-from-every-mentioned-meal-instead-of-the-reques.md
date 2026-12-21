---
id: 5
title: "Swap chooses from every mentioned meal instead of the requested replacement, so unsafe swaps are not refused"
status: closed
created_by: harness
run: 01a29154-b423-7083-b52d-71686e99e7b2
order: larkspur-order-1
stage: verify
created_at: 2026-12-20T03:13:35.671Z
closed_by_commit: 9343bbb6419ad6367a5c8583b4f49fdcf25866ad
closed_at: 2026-12-20T03:15:48.103Z
---

## What to fix
src/facts.ts:516-534 matchSwapCandidates collects every subscription meal named in the ticket, including the meal being swapped out, and src/rules.ts:646-657 filters allergens then picks safe[0]. For 'please swap my veggie stew for mac and cheese' with dairy declared, the candidate list is [veggie stew, mac and cheese]; mac and cheese is dropped and the product calls subscription_swap with 'veggie stew' and replies 'We've swapped your box to veggie stew' instead of refusing and telling the customer the requested meal contains a declared allergen. The product should identify the requested replacement meal(s) from the phrasing ('swap X for/to Y', or the meal not currently in the box), apply the declared-allergen check to those replacements, and refuse with a signed customer reply when the only requested replacement(s) contain a declared allergen rather than swapping to another mentioned meal.

## Rules behind it
- **R5**: If the only requested swap would contain a declared allergen, refuse the swap and tell the customer.

## What the verification found
- **R5** (not_met): src/facts.ts:516-534 matchSwapCandidates returns every subscription meal mentioned in the text, including the meal being swapped out, in mention order; src/rules.ts:646-657 filters allergens then blindly takes safe[0]. For 'please swap my veggie stew for mac and cheese' with declared dairy, candidates are [veggie stew, mac and cheese], mac and cheese is filtered out, and the product calls subscription_swap with 'veggie stew' and tells the customer it swapped to veggie stew instead of refusing the requested allergen swap. Only the simple 'swap to Y' phrasing is refused (test unsafe-swap-refused).
