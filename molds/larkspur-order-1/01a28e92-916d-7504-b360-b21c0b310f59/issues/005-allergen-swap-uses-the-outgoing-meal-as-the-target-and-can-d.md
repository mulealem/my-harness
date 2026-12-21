---
id: 5
title: "Allergen swap uses the outgoing meal as the target and can drop the refusal"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: verify
created_at: 2026-12-19T15:01:11.221Z
closed_by_commit: 078f1a5ae9356950e3d3dc55a2ccf5024573eb4a
closed_at: 2026-12-19T15:04:28.367Z
---

## What to fix
src/intake.ts:776-802,916-934 collects every meal name appearing in the message as a requested swap target in textual order, and src/allergens.ts:41-43 accepts targets[0] if it is safe. A natural request like 'swap my Lentil Stew for Pesto Pasta' (Lentil Stew safe, Pesto Pasta contains declared dairy) resolves to [Lentil Stew, Pesto Pasta], so src/flow.ts:1103-1141 calls subscription_swap with Lentil Stew and replies that the swap was applied, instead of refusing the Pesto Pasta swap and telling the customer it contains dairy. Separately, src/flow.ts:1220-1250 suppresses the allergen refusal whenever another command exists on the same ticket (e.g. skip plus unsafe swap), so the completion reply never tells the customer the swap was refused. The product should identify the requested target meal (prefer the meal being swapped to, e.g. after 'to/for', and ask the customer when two mentioned meals cannot be disambiguated), and whenever the requested target contains a declared allergen perform no swap and include the refusal informing the customer of the allergen in every reply/appended message.

## Rules behind it
- **R10**: Never swap a meal into one that contains an allergen the subscription declares, and if the only possible swap would contain one, refuse the swap and tell the customer.

## What the verification found
- **R10** (not_met): src/allergens.ts:27-54 and src/flow.ts:1103-1141 do refuse when the resolved target contains a declared allergen, but target resolution is wrong: src/intake.ts:776-802 matchMealsInText returns every meal name mentioned in the message in textual order, and src/intake.ts:916-934 puts all of them into requestedMeals; src/allergens.ts:41-43 then allows targets[0] whenever it is safe. Thus 'swap my Lentil Stew for Pesto Pasta' with dairy declared yields targets [Lentil Stew, Pesto Pasta] and executes subscription_swap to Lentil Stew with a 'swap applied' reply, never refusing or telling the customer Pesto Pasta contains dairy. Also src/flow.ts:1220-1250 sets isRefusedSwapButOthers when another command (e.g. skip) exists, falls through, and the completion reply omits the allergen refusal entirely.
