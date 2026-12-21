# Deliveries

One file per Sim Hours run, named by run id: every delivery the harness served in that run, in
order, with the request id, the version that served it (`served_by_version`), the status, the
times the relay handed it over and got the answer, and the answer's summary. The rows come from
the harness's `deliveries.jsonl` and relay log of that run. Sim Hours' own contract-check items
(`check-*`) are not run deliveries and are left out; `run.json` counts them.
