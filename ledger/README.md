# Ledger

One folder per product and run: `<product>/<run>/`. The run folder is the Sim Hours run id; the
Halden product was built by a local replay and uses `replay-<time>`.

Copied from the harness's own ledger of that run (rows of the run only; tokens are stored as
`<redacted>` by the harness): `stages.jsonl` (every stage run, including failed attempts),
`releases.jsonl`, `orders.jsonl`, `tool_calls.jsonl`, `llm_calls.jsonl` (usage and cost of every
model call), `world_calls.jsonl`, and `product_commits.jsonl` (every commit of the product
repository). `worker.log` is the worker's event log where one was kept.

Derived by `tools/export_records.py`: `run.json` (what the run is and its totals),
`orders_received.jsonl`, `stage_summary.json` (time, model calls, cost and deliveries between the
points where a stage ended) and `verify_rounds.json` (each verification round and the issues it
opened). Each derived file states its method.

Not copied: `llm_messages.jsonl`, the raw prompts and answers (hundreds of megabytes per run).
