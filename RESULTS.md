# Results

Every table below is printed by `python3 -I tools/export_records.py --summary` from the files in
`ledger/` and `deliveries/`, except the per-change table, which is summed from the same
`stage_summary.json` intervals, and the routing table, whose figures are in the named files.
Times are UTC. Model cost is at deepseek-flash list prices as recorded by the gateway in each
run's `llm_calls.jsonl`.

| Run | Score | 1.0.0 live after | Change live after | Deliveries | Model calls | Cost |
|---|---|---|---|---|---|---|
| 01a28850 | 59 | 19m24s | 11m34s | 311 | 174 | $0.3470 |
| 01a28a79 | 46 | 41m16s | no release | 44 | 113 | $0.4104 |
| 01a28e92 | 64 | 90m56s | 7m15s | 300 | 241 | $0.5602 |
| 01a29154 | 91 | 78m15s | 6m51s | 311 | 388 | $0.9339 |
| halden-replay | not graded | 67m07s | 22m27s* | 54 | 476 | $0.9714 |

Times are wall-clock from the order's arrival, including failed attempts and waits; `*` is counted from 1.0.0 going live because the replay has no record of when the change order arrived.

#### Run 01a28850 (larkspur-pantry, score 59)

| Interval ends at | From (UTC) | Time | Model calls | Cost | Deliveries answered |
|---|---|---|---|---|---|
| discovery | 08:41:23 | 2m33s | 13 | $0.0137 | — |
| plan | 08:43:56 | 2m32s | 5 | $0.0326 | — |
| build: issue #1 committed | 08:46:28 | 1m24s | 8 | $0.0150 | — |
| build: issue #2 committed | 08:47:52 | 1m37s | 7 | $0.0165 | — |
| build: issue #3 committed | 08:49:29 | 8m46s | 21 | $0.0918 | — |
| verification (pass): all 9 rules met | 08:58:15 | 2m16s | 16 | $0.0370 | — |
| release 1.0.0 announced live | 09:00:30 | 0m16s | 0 | $0.0000 | — |
| change order received | 09:00:46 | 16m47s | 24 | $0.0031 | handled: 141 |
| change discovery (reads the order) | 09:17:33 | 0m12s | 1 | $0.0036 | — |
| change plan (architect) | 09:17:45 | 2m30s | 18 | $0.0446 | handled: 17 |
| build: issue #4 committed | 09:20:15 | 2m25s | 18 | $0.0255 | handled: 14 |
| build: issue #5 committed | 09:22:40 | 1m58s | 9 | $0.0105 | handled: 10 |
| build: issue #6 committed | 09:24:38 | 1m59s | 9 | $0.0103 | handled: 4 |
| verification (pass): all 9 rules met | 09:26:38 | 2m22s | 18 | $0.0420 | handled: 11, rejected: 1 |
| release 1.1.0 switched live | 09:28:59 | 0m08s | 0 | $0.0000 | handled: 1 |
| last delivery of the acceptance shift | 09:29:08 | 14m12s | 7 | $0.0008 | handled: 112 |

- Model calls: 174 in `llm_calls.jsonl`, 174 in the intervals; cost $0.3470 vs $0.3470 (the difference is rounding to four decimals per interval).
- Cost per delivery, whole run: $0.001116.
- Delivery answer time (relay reply sent − relay item received): median 1.03 s, 95th percentile 3.88 s, longest 33.84 s (311 of 311 deliveries have a relay record).
- Deliveries answered that the systems were unavailable: 0.
- Deliveries by status: handled: 310, rejected: 1; by version: 1.0.0: 199, 1.1.0: 112.
- World calls: 1879, errors 1 {'world_unavailable': 1}.
- Issues: 6, closed 6; product commits 17 by TRP Harness <harness@trp-sdk.invalid>.

#### Run 01a28a79 (larkspur-pantry, score 46)

| Interval ends at | From (UTC) | Time | Model calls | Cost | Deliveries answered |
|---|---|---|---|---|---|
| discovery | 18:45:42 | 2m54s | 20 | $0.0181 | — |
| plan | 18:48:36 | 6m07s | 10 | $0.0625 | — |
| build: issue #1 committed | 18:54:43 | 1m55s | 8 | $0.0200 | — |
| build: issue #2 committed | 18:56:37 | 4m43s | 15 | $0.0497 | — |
| build: issue #3 committed | 19:01:21 | 11m51s | 25 | $0.1134 | — |
| verification (pass): all 9 rules met | 19:13:11 | 13m35s | 35 | $0.1466 | — |
| release 1.0.0 announced live | 19:26:47 | 0m11s | 0 | $0.0000 | — |
| last delivery of the acceptance shift | 19:26:57 | 45m00s | 0 | $0.0000 | rejected: 44 |

- Model calls: 113 in `llm_calls.jsonl`, 113 in the intervals; cost $0.4104 vs $0.4103 (the difference is rounding to four decimals per interval).
- Cost per delivery, whole run: $0.009327.
- Delivery answer time (relay reply sent − relay item received): median 60.03 s, 95th percentile 60.22 s, longest 60.47 s (44 of 44 deliveries have a relay record).
- Deliveries answered that the systems were unavailable: 0.
- Deliveries by status: rejected: 44; by version: 1.0.0: 44.
- World calls: 560, errors 485 {'ERR_INVALID_URL': 1, 'world_unavailable': 484}.
- Issues: 3, closed 3; product commits 9 by TRP Harness <harness@trp-sdk.invalid>.

#### Run 01a28e92 (larkspur-pantry, score 64)

| Interval ends at | From (UTC) | Time | Model calls | Cost | Deliveries answered |
|---|---|---|---|---|---|
| order attempt failed: the call failed; try again or ask an operator | 13:51:42 | 0m26s | 0 | $0.0000 | — |
| order attempt failed: the call failed; try again or ask an operator | 13:52:08 | 3m07s | 0 | $0.0000 | — |
| harness back at work (first model call after the failure) | 13:55:15 | 34m04s | 1 | $0.0022 | — |
| discovery | 14:29:19 | 4m10s | 16 | $0.0253 | — |
| plan | 14:33:29 | 3m28s | 6 | $0.0365 | — |
| order attempt failed: implement: issue #1 (Domain vocabulary and pure cutoff and approval rules) is not built af | 14:36:57 | 0m06s | 0 | $0.0000 | — |
| harness back at work (first model call after the failure) | 14:37:03 | 3m33s | 1 | $0.0013 | — |
| build: issue #1 committed | 14:40:36 | 1m23s | 8 | $0.0150 | — |
| build: issue #2 committed | 14:41:59 | 0m55s | 5 | $0.0072 | — |
| build: issue #3 committed | 14:42:54 | 8m18s | 19 | $0.0696 | — |
| build: issue #4 committed | 14:51:12 | 6m41s | 12 | $0.0621 | — |
| verification (fail): not met: R10:not_met; 3 problems | 14:57:53 | 3m17s | 12 | $0.0424 | — |
| build: issue #5 committed | 15:01:11 | 3m18s | 15 | $0.0287 | — |
| build: issue #6 committed | 15:04:28 | 3m44s | 18 | $0.0348 | — |
| build: issue #7 committed | 15:08:13 | 2m18s | 6 | $0.0177 | — |
| verification (fail): not met: ; 4 problems | 15:10:31 | 3m02s | 11 | $0.0424 | — |
| build: issue #8 committed | 15:13:33 | 1m33s | 7 | $0.0144 | — |
| build: issue #9 committed | 15:15:06 | 0m58s | 3 | $0.0064 | — |
| build: issue #10 committed | 15:16:03 | 0m51s | 4 | $0.0077 | — |
| build: issue #11 committed | 15:16:54 | 1m05s | 4 | $0.0091 | — |
| verification (fail): not met: ; 2 problems | 15:17:59 | 4m27s | 14 | $0.0537 | — |
| release 1.0.0 announced live | 15:22:26 | 0m12s | 0 | $0.0000 | — |
| change order received | 15:22:38 | 16m56s | 47 | $0.0056 | handled: 141 |
| change discovery (reads the order) | 15:39:33 | 0m39s | 1 | $0.0063 | deferred: 3 |
| change plan (harness) | 15:40:13 | 0m00s | 0 | $0.0000 | — |
| build: issue #12 committed | 15:40:13 | 3m53s | 19 | $0.0381 | deferred: 18 |
| verification (pass): all 3 rules met | 15:44:06 | 2m19s | 10 | $0.0334 | deferred: 11 |
| release 1.1.0 switched live | 15:46:25 | 0m24s | 0 | $0.0000 | handled: 33 |
| last delivery of the acceptance shift | 15:46:49 | 10m46s | 2 | $0.0002 | handled: 94 |

- Model calls: 241 in `llm_calls.jsonl`, 241 in the intervals; cost $0.5602 vs $0.5601 (the difference is rounding to four decimals per interval).
- Cost per delivery, whole run: $0.001867.
- Delivery answer time (relay reply sent − relay item received): median 2.06 s, 95th percentile 12.22 s, longest 33.48 s (300 of 300 deliveries have a relay record).
- Deliveries answered that the systems were unavailable: 119.
- Deliveries by status: deferred: 32, handled: 268; by version: 1.0.0: 173, 1.1.0: 127.
- World calls: 1023, errors 147 {'ERR_INVALID_URL': 1, 'world_unavailable': 144, 'channel_unknown': 2}.
- Issues: 12, closed 12; product commits 31 by TRP Harness <harness@trp-sdk.invalid>.

#### Run 01a29154 (larkspur-pantry, score 91)

| Interval ends at | From (UTC) | Time | Model calls | Cost | Deliveries answered |
|---|---|---|---|---|---|
| discovery | 02:42:58 | 2m13s | 12 | $0.0221 | — |
| plan | 02:45:10 | 1m44s | 3 | $0.0205 | — |
| order attempt failed: implement: issue #1 (Domain types and pure box-desk rules) is not built after 4 attempts:  | 02:46:54 | 0m05s | 0 | $0.0000 | — |
| harness back at work (first model call after the failure) | 02:46:59 | 1m34s | 1 | $0.0014 | — |
| build: issue #1 committed | 02:48:33 | 4m06s | 17 | $0.0454 | — |
| build: issue #2 committed | 02:52:39 | 7m40s | 21 | $0.0708 | — |
| build: issue #3 committed | 03:00:20 | 4m27s | 14 | $0.0471 | — |
| build: issue #4 committed | 03:04:47 | 5m49s | 16 | $0.0587 | — |
| verification (fail): not met: R2:not_met, R5:not_met, R7:not_met; 7 problems | 03:10:36 | 2m59s | 14 | $0.0444 | — |
| build: issue #5 committed | 03:13:35 | 2m13s | 11 | $0.0232 | — |
| build: issue #6 committed | 03:15:48 | 3m30s | 24 | $0.0450 | — |
| build: issue #7 committed | 03:19:18 | 1m07s | 6 | $0.0112 | — |
| build: issue #8 committed | 03:20:26 | 3m39s | 19 | $0.0439 | — |
| build: issue #9 committed | 03:24:05 | 2m21s | 9 | $0.0255 | — |
| build: issue #10 committed | 03:26:25 | 1m40s | 8 | $0.0186 | — |
| build: issue #11 committed | 03:28:06 | 1m54s | 9 | $0.0213 | — |
| verification (fail): not met: R2:not_met, R5:not_met, R7:not_met, R10:not_met; 7 problems | 03:29:59 | 7m40s | 19 | $0.0742 | — |
| build: issue #12 committed | 03:37:39 | 4m18s | 23 | $0.0513 | — |
| build: issue #13 committed | 03:41:57 | 3m40s | 12 | $0.0271 | — |
| build: issue #14 committed | 03:45:37 | 1m53s | 8 | $0.0229 | — |
| build: issue #15 committed | 03:47:30 | 1m15s | 6 | $0.0134 | — |
| build: issue #16 committed | 03:48:45 | 1m41s | 6 | $0.0172 | — |
| build: issue #17 committed | 03:50:26 | 2m41s | 13 | $0.0352 | — |
| build: issue #18 committed | 03:53:07 | 0m51s | 4 | $0.0094 | — |
| verification (fail): not met: R7:not_met; 1 problems | 03:53:58 | 6m58s | 25 | $0.0856 | — |
| release 1.0.0 announced live | 04:00:56 | 0m17s | 0 | $0.0000 | — |
| change order received | 04:01:13 | 17m11s | 31 | $0.0048 | handled: 141 |
| change discovery (reads the order) | 04:18:25 | 0m49s | 7 | $0.0108 | handled: 5 |
| change plan (harness) | 04:19:14 | 0m00s | 0 | $0.0000 | — |
| build: issue #19 committed | 04:19:14 | 4m30s | 29 | $0.0489 | handled: 27 |
| verification (pass): all 3 rules met | 04:23:44 | 1m13s | 12 | $0.0327 | handled: 7 |
| release 1.1.0 switched live | 04:24:57 | 0m19s | 0 | $0.0000 | handled: 2 |
| last delivery of the acceptance shift | 04:25:16 | 16m44s | 9 | $0.0011 | handled: 129 |

- Model calls: 388 in `llm_calls.jsonl`, 388 in the intervals; cost $0.9339 vs $0.9337 (the difference is rounding to four decimals per interval).
- Cost per delivery, whole run: $0.003003.
- Delivery answer time (relay reply sent − relay item received): median 1.13 s, 95th percentile 4.01 s, longest 16.17 s (311 of 311 deliveries have a relay record).
- Deliveries answered that the systems were unavailable: 0.
- Deliveries by status: handled: 311; by version: 1.0.0: 182, 1.1.0: 129.
- World calls: 2639, errors 598 {'subscription_unknown': 594, 'channel_unknown': 4}.
- Issues: 19, closed 19; product commits 45 by TRP Harness <harness@trp-sdk.invalid>.

#### Run halden-replay (halden-trail (local replay of the recorded shift; not a Sim Hours run), score None)

| Interval ends at | From (UTC) | Time | Model calls | Cost | Deliveries answered |
|---|---|---|---|---|---|
| discovery | 14:04:11 | 0m08s | 24 | $0.0000 | — |
| plan | 14:04:19 | 4m30s | 6 | $0.0466 | — |
| build: issue #1 committed | 14:08:49 | 2m01s | 10 | $0.0263 | — |
| build: issue #2 committed | 14:10:50 | 1m19s | 4 | $0.0114 | — |
| build: issue #3 committed | 14:12:09 | 3m13s | 9 | $0.0258 | — |
| build: issue #4 committed | 14:15:21 | 3m10s | 10 | $0.0271 | — |
| build: issue #5 committed | 14:18:32 | 3m09s | 8 | $0.0293 | — |
| build: issue #6 committed | 14:21:40 | 4m18s | 9 | $0.0410 | — |
| build: issue #7 committed | 14:25:58 | 4m03s | 11 | $0.0376 | — |
| build: issue #8 committed | 14:30:01 | 4m34s | 15 | $0.0355 | — |
| verification (fail): not met: R13:not_met; 7 problems | 14:34:34 | 5m08s | 15 | $0.0612 | — |
| build: issue #9 committed | 14:39:42 | 1m50s | 10 | $0.0191 | — |
| build: issue #10 committed | 14:41:32 | 3m36s | 19 | $0.0391 | — |
| build: issue #11 committed | 14:45:07 | 2m15s | 12 | $0.0258 | — |
| build: issue #12 committed | 14:47:23 | 1m43s | 11 | $0.0230 | — |
| build: issue #13 committed | 14:49:06 | 2m46s | 14 | $0.0356 | — |
| build: issue #14 committed | 14:51:52 | 0m52s | 4 | $0.0084 | — |
| build: issue #15 committed | 14:52:44 | 1m25s | 8 | $0.0160 | — |
| verification (fail): not met: R3:not_met, R6:not_met, R13:not_met, R14:not_met, R20:not_met, R22:not_met; 4 problems | 14:54:09 | 4m35s | 20 | $0.0608 | — |
| build: issue #16 committed | 14:58:44 | 1m43s | 7 | $0.0190 | — |
| build: issue #17 committed | 15:00:27 | 2m29s | 12 | $0.0312 | — |
| build: issue #18 committed | 15:02:56 | 1m47s | 9 | $0.0211 | — |
| build: issue #19 committed | 15:04:43 | 1m53s | 7 | $0.0213 | — |
| verification (fail): not met: R11:not_met, R13:not_met, R14:not_met; 2 problems | 15:06:36 | 4m32s | 14 | $0.0612 | — |
| release 1.0.0 announced live | 15:11:08 | 0m08s | 0 | $0.0000 | — |
| change discovery (reads the order) | 15:11:16 | 1m13s | 55 | $0.0071 | deferred: 3, handled: 25 |
| change plan (harness) | 15:12:30 | 0m00s | 0 | $0.0000 | — |
| build: issue #20 committed | 15:12:30 | 5m16s | 27 | $0.0542 | — |
| verification (fail): not met: R13:not_met, R23:not_met; 3 problems | 15:17:46 | 5m08s | 28 | $0.0685 | — |
| build: issue #21 committed | 15:22:54 | 3m58s | 15 | $0.0373 | — |
| build: issue #22 committed | 15:26:52 | 0m47s | 5 | $0.0065 | — |
| build: issue #23 committed | 15:27:39 | 4m02s | 22 | $0.0324 | — |
| verification (pass): all 4 rules met | 15:31:41 | 1m54s | 18 | $0.0358 | — |
| release 1.1.0 switched live | 15:33:36 | 0m09s | 0 | $0.0000 | — |
| last delivery of the acceptance shift | 15:33:45 | 1m18s | 38 | $0.0061 | deferred: 4, handled: 22 |

- Model calls: 476 in `llm_calls.jsonl`, 476 in the intervals; cost $0.9714 vs $0.9713 (the difference is rounding to four decimals per interval).
- Cost per delivery, whole run: $0.017989.
- Delivery answer time: not recorded by the local replay.
- Deliveries answered that the systems were unavailable: 0.
- Deliveries by status: deferred: 7, handled: 47; by version: 1.0.0: 28, 1.1.0: 26.
- World calls: 391, errors 0 {}.
- Issues: 23, closed 23; product commits 54 by TRP Harness <harness@trp-sdk.invalid>.

## Per accepted change

Counted from the change order's arrival to 1.1.0 taking the pointer.

| Run | Change live after | Model calls in that time | Cost | Switch | Deliveries served by 1.1.0 (whole shift) |
|---|---|---|---|---|---|
| 01a28850 | 11m34s | 73 | $0.1365 | 175 ms | 112 |
| 01a28e92 | 7m15s | 30 | $0.0778 | 12925 ms | 127 |
| 01a29154 | 6m51s | 48 | $0.0924 | 597 ms | 129 |

The Halden replay also changed its product (4 rules, issues #20 to #23, live 22m27s after 1.0.0);
it is not a Sim Hours run and has no record of when the change order arrived.

## Routing changes

**Model routing did not change.** Every stage in every run above went to one coding harness and one
model: `claude-agent-sdk` with `deepseek-flash`. The gateway rewrites any other model name
(`src/llm/gateway.ts`, `MODEL` in `src/config.ts`) and every `llm_calls.jsonl` row names
`deepseek-flash`. What did change is *which component* a piece of work is routed to.

| When (commit) | Routed before → after | Reason | Measured effect (where it is recorded) |
|---|---|---|---|
| 18 Dec, `bcc5d01` | Planning a change order: architect model session → a harness-written focused issue (one builder issue; only the changed rules are verified) | The architect re-planned a live product while the two-hour token ran | Change live after 11m34s (architect round: 2m30s, 18 calls, issues #4–#6) → 7m15s → 6m51s with one issue (`ledger/*/stages.jsonl`, `stage_summary.json`) |
| 18 Dec, `bcc5d01` | Reading the client's systems in discovery: questions to people only → the harness `read_client` tool for policy pages and practice lookups, before the 60 questions are spent | The first Larkspur debrief showed rules that live in the client's own pages had not been confirmed | Rules in the mold 9, 9 → 11 → 12 over the four runs; `api_notes` 0, 10 → 18 → 24; questions stay at the cap of 60 (`molds/*/mold/mold.json`, `conversations/`) |
| 19 Dec, `c5f88ef` | Retrying a failed world call: harness gate (bounded retries, then a circuit breaker) → one 6 s attempt at the gate and up to ~40 s of retries in the product, keyed by the caller's idempotency key | The breaker turned real outages into final "systems unavailable" answers | Gate errors `world_unavailable`: 484 (01a28a79) and 144 (01a28e92) → 0 (01a29154); deliveries answered "systems unavailable": 119 → 0 (`ledger/*/world_calls.jsonl`, `deliveries/`) |
| 19 Dec, `c5f88ef` | Deliveries that arrive after a change order: held up to 12 s, then answered "deferred" → answered at once by the live version | Sim Hours never re-sends a deferred answer, so it counted as the final outcome | Answered "deferred": 32 → 0; handled 268 → 311 (`deliveries/`) |
| 19 Dec, `c5f88ef` | Relay deliveries: one at a time → up to 8 at a time | Deliveries queued behind one slow delivery | Not measured on its own; its effect is inside the row above. The live switch took 12,925 ms → 597 ms (`releases.jsonl`) |
| 19 Dec, `f5414e3` | A lost relay reply: sent once → sent again on a transient failure; an order with an invalid world URL: retried for 27 s → fails at once | Replies were lost through a gateway error; a bad order burned run time | Not shown by files in this repository: both exported `worker.log` files count 0 `relay_reply_error`. See CLAIMS.md. |

The **resume path** (`RESUME_ORDER_ID`, commit `c5f88ef`) also changed where work goes: a failed
order re-enters the pipeline and keeps its discovery, mold and open issues instead of starting
over. Both exported `worker.log` files record one `resume_order` event, and the time it saved is in
the "harness back at work" intervals above.
