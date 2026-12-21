# Claims

Each claim names the file that backs it. Paths are in this repository. `ledger/<run>/` means
`ledger/<product>/<run>/` as listed in `RELEASES.md`.

## Claims

| # | Claim | Backing file(s) |
|---|---|---|
| 1 | One coding harness and one model are registered: `claude-agent-sdk` and `deepseek-flash`. `describe` reports both, and the gateway rewrites any other model name. | `src/frontdoor/frontdoor.ts`, `src/config.ts` (`MODEL`), `src/llm/gateway.ts`; the `model` field of every row in `ledger/<run>/llm_calls.jsonl` |
| 2 | The harness creates each product repository and its issues under its own identity. Every commit in every run is `TRP Harness <harness@trp-sdk.invalid>` with `Run`, `Order`, `Stage`, `Harness`, `Model` trailers, and issue files carry the run, the stage that opened them and the commit that closed them. | `src/product/home.ts` (`HARNESS_GIT_IDENTITY`, `createIssue`), `ledger/<run>/product_commits.jsonl`, `molds/<product>/<run>/issues/*.md` |
| 3 | Every release names its version, commit, time and Sim Hours run, and each release commit is a ledger entry. | `RELEASES.md`, `ledger/<run>/releases.jsonl`, `ledger/<run>/product_commits.jsonl` |
| 4 | Each mold follows from a logged conversation: a rule must cite a real logged answer, and every default is marked with what it needs and why. In the final Larkspur mold: 12 rules, 10 defaults all with a reason, 60 logged questions. | `conversations/larkspur-order-1/01a29154-b423-7083-b52d-71686e99e7b2/larkspur-order-1.jsonl`, `molds/larkspur-order-1/01a29154-…/mold/mold.json`, `src/discovery/agent.ts` (citation and default checks) |
| 5 | The checks live in this repository and the builders cannot read them. No separate checks repository exists. | `DESIGN.md` ("Where the checks live"), `src/stages/verify.ts`, `src/stages/smoke.ts`, `src/stages/build.ts`, `src/sandbox/docker.ts` (only the product directory is mounted) |
| 6 | Nothing gates a release except these checks: product tests after every builder turn, a verdict for every rule, and the contract smoke before traffic. A failed check stops the candidate and the old version stays live. | `src/stages/build.ts`, `src/stages/pipeline.ts` (`verifyLoop`, release path), `src/stages/smoke.ts`, `ledger/<run>/stages.jsonl` |
| 7 | Every rule has a check on every verification round, and the rounds repeat the money rules: at most three rounds per order, each giving every requested rule exactly one verdict. In the final run the first product had 3 rounds over 12 rules and the change 1 round over its 3 changed rules. | `ledger/<run>/verify_rounds.json`, `src/stages/verify.ts` (`checkVerification`), `src/stages/pipeline.ts` |
| 8 | The traffic channel answers each `request_id` once, returns the first answer for a repeat, and records the version that served it. | `src/traffic/channel.ts`, `src/frontdoor/frontdoor.ts`, `test/change-overlay.test.ts`, `test/frontdoor.test.ts`, `deliveries/01a29154-b423-7083-b52d-71686e99e7b2.jsonl` (`served_by_version` on all 311 rows) |
| 9 | A change goes live without stopping traffic: the new version starts beside the old one and the pointer moves in milliseconds (597 ms in the final run). | `src/deploy/deployer.ts`, `src/traffic/channel.ts`, `ledger/larkspur-order-1/01a29154-…/releases.jsonl`, `ledger/…/stage_summary.json` (deliveries answered during the change) |
| 10 | The figures in `RESULTS.md` follow from the records: the tables are printed from `ledger/` and `deliveries/`, and model calls and cost per interval add up to the run totals. | `RESULTS.md`, `tools/export_records.py`, `ledger/<run>/run.json`, `ledger/<run>/stage_summary.json` |
| 11 | The final Larkspur run scored 91/100, served 311 deliveries (182 by 1.0.0, 129 by 1.1.0), went live 78m15s after the order, and changed live 6m51s after the change order. | `ledger/larkspur-order-1/01a29154-…/run.json`, `deliveries/01a29154-….jsonl`, `RESULTS.md` (the score itself: see gap 12) |
| 12 | The presentation in this repository shows the structure and the challenges with the same figures. | `docs/harness-presentation.pptx` (file inside the repository; its figures are those in `RESULTS.md`) |

## Known gaps

**In the final product's behaviour** (from the Sim Hours debrief of run `01a29154`; the tickets are in `deliveries/01a29154-….jsonl`):

1. **Approvals failed on two tickets.** LK-5 and LK-6: the client's chat tool refused the approval request with `channel_unknown` in both channel spellings, and the tickets ended with an internal error (`ledger/…/world_calls.jsonl`: 4 `channel_unknown`).
2. **A compound ticket was collapsed.** LK-14 ("spoiled yoghurt, photo attached" plus "bread missing") got one 7.50 card refund instead of a 3.00 store credit and a 4.50 refund.
3. **Tickets during the change window.** LK-21 and LK-23 arrived before 1.1.0 took the pointer and were served by 1.0.0's rules.
4. **Lookups without a subscription.** 594 world lookups answered `subscription_unknown`; routine tickets were left for customer care.

**In the harness:**

5. **Releases with an unmet rule.** Rounds stop at three, then the product is released. The final run's 1.0.0 was released with R7 judged `not_met` (1 problem left). Run `01a28e92` released 1.0.0 with 2 problems left; the Halden replay released 1.0.0 with 2 problems left (its 1.1.0 passed) (`ledger/<run>/verify_rounds.json`).
6. **No planted-bug record.** Nothing plants a known bug to show the verifier catching it. The record shows only real problems found (`verify_rounds.json`), and the harness's own tests run a scripted agent, not the model (`test/`).
7. **No separate examiner.** The verifier is the same model as the builder, separated only by a fresh context and read-only tools. There are no sealed hold-out checks; Sim Hours grades the live run.
8. **A build takes most of the two-hour token.** The first product went live 78 to 91 minutes after the order in the last two runs, and the acceptance shift needs about 40 minutes. A slower build would cut the shift short.
9. **The builder's context grows.** One builder session is resumed issue after issue; the largest single prompt in the final run was 618k tokens, and three turns returned nothing at the 32k output limit (`ledger/…/llm_calls.jsonl`).
10. **Runs fail and need a person to resume.** Two Sim Hours attempts produced no release (`01a28cfa-…`: the worker was replaced after the order arrived; `01a28cff-…`: a world request timed out in discovery). In two later runs a failed order was resumed by hand (`worker.log`, `resume_order`).
11. **Halden Trail was not graded with this harness.** Its records are a local replay against recorded world answers, and that replay still used the old change path (7 deliveries answered "deferred").
12. **Scores are not in any file here.** The Sim Hours composite scores come from the assignment's run list, not from this repository's records.
13. **What is left out of the repository.** Raw model messages (hundreds of megabytes per run), the products' application code and git histories (only their commit lists and the mold, issues, plan and architecture files are here), and worker logs for all runs but two.
14. **One routing change has no measured effect on record** (retries for lost relay replies, commit `f5414e3`): both exported worker logs show zero lost replies (`RESULTS.md`).

## A note to a client

Before you trust this with real customers, check four things yourself.

1. **Run it on your own world and read the ledger, not the summary.** Every decision the harness
   makes is a row in `ledger/`: what was asked, what was answered, which commit closed which
   issue, which version served each delivery. If a figure matters to you, open the file it comes
   from; `RESULTS.md` tells you which.
2. **Know what the checks are.** The product's own tests, a second reading of every rule by the
   same model, and a smoke test. That catches many mistakes (14 issues in the final run) and not
   all: rule R7 shipped unmet, and two approval tickets failed. Treat the first release as a
   strong draft that needs your own acceptance tests on money-moving cases.
3. **Expect to watch the clock and the worker.** The first build takes over an hour of a
   two-hour window, and when a run fails someone has to resume it.
4. **Decide what you would rather have**: one cheap model everywhere (this harness, about one
   US dollar per run), or a second, stronger model as an independent examiner, which this
   harness does not have.
