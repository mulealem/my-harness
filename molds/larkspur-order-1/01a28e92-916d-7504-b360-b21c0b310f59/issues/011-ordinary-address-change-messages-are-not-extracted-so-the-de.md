---
id: 11
title: "Ordinary address-change messages are not extracted, so the desk asks again for an address already written"
status: closed
created_by: harness
run: 01a28e92-916d-7504-b360-b21c0b310f59
order: larkspur-order-1
stage: verify
created_at: 2026-12-19T15:13:33.183Z
closed_by_commit: 97c92977f90433f3837024309abdc0aac8ef6cea
closed_at: 2026-12-19T15:17:59.463Z
---

## What to fix
src/intake.ts:641-653 extractNewAddress only matches 'new address:' or a line starting 'address:' with a colon. A customer writing 'Please change my address to 14 Harbour Road, Galway' (address_change true) yields newAddress undefined, so facts.missing includes 'address' and flow.ts:1097-1124 replies asking for the full address and leaves the ticket pending with no change. Address changes are a main ticket type and a box change governed by R2's cutoff timing; parse common plainly-stated phrasings ('change/set my address to X', 'new address is X', 'deliver to X') instead of requiring a colon label.

## Rules behind it
- **R2**: A box change requested after its delivery day's packing cutoff applies to the following week.

## What the verification found
- **R2** (met): src/rules.ts:173-197 changeTiming returns appliesTo:'following-week', deliveryDate+7d and weekOf(nextDate) whenever now > cutoffMs; src/flow.ts:1159-1199 uses nextDeliveryDate for skip/pause/cancel/swap and passes subTiming.week to subscription_skip; flow.ts:1275-1330 rolls an after-cutoff address change to the following week's order date (or hands off if none exists). tests/flow.test.ts skip_after_cutoff_targets_following_week and rules.test.ts cutoff boundaries.
