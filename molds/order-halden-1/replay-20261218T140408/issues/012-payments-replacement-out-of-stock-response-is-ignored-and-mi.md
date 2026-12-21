---
id: 12
title: "payments_replacement out_of_stock response is ignored and missing stock skips replacement"
status: closed
created_by: harness
run: rehearsal-fcf75e80
order: order-halden-1
stage: verify
created_at: 2026-12-18T14:39:42.972Z
closed_by_commit: 90610bc9d9f50196846f3d0bf75f69f305940123
closed_at: 2026-12-18T14:49:06.053Z
---

## What to fix
src/policy.ts:125 defaults an absent line stock to 0, so a defective item on an order record that omits stock is refunded without ever attempting the replacement R6 requires to be offered first. Conversely, if the line shows stock>0 and payments_replacement returns {status:'out_of_stock'} (the world documents this return), src/effects.ts:641-653 treats it as a successful effect and src/ticket-flow.ts:728-762 replies 'A replacement has been arranged', sets solved and still issues the free label/shipping refund with no item refund. Handle the payments_replacement result: if status is out_of_stock (and likewise if stock is unknown, attempt the replacement first), fall back to the full R6 refund (or leave for a person with no misleading solved reply) rather than reporting a replacement was shipped.

## Rules behind it
- **R6**: Rule R3: for a defect, offer a replacement first, and if it is out of stock or declined, refund the item in full.

## What the verification found
- **R6** (met): src/policy.ts:130-149 returns replacement when defectCovered && stock>0 && !replacementDeclined, otherwise a refund; src/amounts.ts:284-330 refunds the full remaining line price (plus free label/shipping refund since customerError) when out of stock or declined; src/ticket-flow.ts:609-665 builds replacement or refund plan accordingly; tests test/ticket-flow.test.ts:534-599 cover replacement, out-of-stock and declined.
