# Releases

Every release the harness made in the recorded runs, from each run's `releases.jsonl`. `Built` is
when the release commit was built; `Live` is when the world was told (`mark_build_complete` for
1.0.0, `report_change_live` for 1.1.0). `Switch` is the time the live pointer moved from the
previous version. All times are UTC. The earliest release of Friday's client (Larkspur Pantry) is
18 Dec 2026 09:00:46 UTC.

## Releases

| Product | Version | Commit | Built (UTC) | Live (UTC) | Switch (ms) | Sim Hours run |
|---|---|---|---|---|---|---|
| larkspur-order-1 | 1.0.0 | `61a9bd6c4cde` | 2026-12-18T09:00:42Z | 2026-12-18T09:00:46Z | — | 01a28850-1ffe-770c-9bbc-4559b1705bfc |
| larkspur-order-1 | 1.1.0 | `2d4cafaad506` | 2026-12-18T09:29:07Z | 2026-12-18T09:29:08Z | 175 | 01a28850-1ffe-770c-9bbc-4559b1705bfc |
| larkspur-order-1 | 1.0.0 | `274948b098da` | 2026-12-18T19:26:54Z | 2026-12-18T19:26:57Z | — | 01a28a79-4951-7416-8a6a-b162b4288cb5 |
| larkspur-order-1 | 1.0.0 | `8638efe47b7b` | 2026-12-19T15:22:33Z | 2026-12-19T15:22:38Z | — | 01a28e92-916d-7504-b360-b21c0b310f59 |
| larkspur-order-1 | 1.1.0 | `c2d6024f7864` | 2026-12-19T15:46:35Z | 2026-12-19T15:46:49Z | 12925 | 01a28e92-916d-7504-b360-b21c0b310f59 |
| larkspur-order-1 | 1.0.0 | `1904947e7151` | 2026-12-20T04:01:08Z | 2026-12-20T04:01:13Z | — | 01a29154-b423-7083-b52d-71686e99e7b2 |
| larkspur-order-1 | 1.1.0 | `098d6696c964` | 2026-12-20T04:25:10Z | 2026-12-20T04:25:16Z | 597 | 01a29154-b423-7083-b52d-71686e99e7b2 |
| order-halden-1 | 1.0.0 | `ab20ca0994d7` | 2026-12-18T15:11:15Z | 2026-12-18T15:11:16Z | — | local replay (not graded) |
| order-halden-1 | 1.1.0 | `f3c65d3880b6` | 2026-12-18T15:33:44Z | 2026-12-18T15:33:45Z | 75 | local replay (not graded) |

## Reading a release

- **Commit.** The full SHA is in `releases.jsonl`; it is the last commit of the product repository
  at build time. Every commit of each product is listed in
  `ledger/<product>/<run>/product_commits.jsonl` with author, time and trailers (`Run`, `Order`,
  `Stage`, `Harness`, `Model`, `Fixes`). Every commit in every run is authored and committed as
  `TRP Harness <harness@trp-sdk.invalid>`.
- **Run.** The Sim Hours run id is the `run_id` of every ledger row and the `Run:` trailer of every
  commit. The Halden product was built by a local replay of the recorded shift, not in a Sim Hours
  run, and was not graded.
- **Issues in a release.** Each issue closed before the release commit is part of it: the issue
  files are in `molds/<product>/<run>/issues/`, each with `closed_by_commit` in its front matter,
  and the closing commit carries `Fixes #n`. Example, 1.0.0 of run `01a29154`: issue #7 was opened
  at 03:13:35 UTC by verification round 1 and closed by `4a2ce94cbd4e…`, which comes before the
  release commit `1904947e7151…` in `product_commits.jsonl`.
- **Not released.** Two attempts made no release and are in `ledger/` with their order record only:
  `01a28cfa-b29d…` (the worker was replaced right after the order arrived) and `01a28cff-605b…`
  (the order failed in discovery on a world request timeout).
