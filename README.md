# TRP delivery harness — Claude Agent SDK alternative

An independent alternative to `/root/trp_week_2`, built from scratch on the **Claude Agent SDK**
(`@anthropic-ai/claude-agent-sdk`, Claude Code's agent runtime) with **one model for every LLM
call: `deepseek-flash`** (DeepSeek's Anthropic-compatible endpoint). It is scenario-agnostic: no
code, prompt, template or test knows the Halden returns desk. Rules, tools, deliveries and domain
come from each client's world at run time.

The old harness is untouched and remains the fallback; only one relay worker talks to the Sim
Hours endpoint at a time.

## Requirements

- Node 22 (`>=22`), Docker with the socket available.
- `/root/.config/trp/secrets.env` with `DEEPSEEK_API_KEY` (read at runtime; never in the repo, a
  container, a log or the ledger).
- `/root/.config/trp/simhours_relay.env` with `RELAY_KEY` for a Sim Hours relay worker.
- Builder image (built once, contains Node 22 + the SDK and its bundled Claude Code CLI):
  `docker build -t trp-sdk-builder:dev -f docker/builder.Dockerfile .`

## Commands

```bash
npm install
npm run build                 # tsc -> dist/
npm test                      # 30 tests: unit + scripted end-to-end + change overlay/gate + replay cache, no network/keys (Docker for the kit test)
npm run doctor                # Node, Docker, image, SDK -> gateway -> deepseek-flash round trip, model forced
DEMO_REAL=1 npm run demo      # a real deepseek-flash run on a NEW scenario (Maple Library loans desk)
npm start                     # the front door (MCP over Streamable HTTP) on PORT (default 4310)
npm run kill                  # writes state/KILL: the gateway refuses every later model call
```

Sim Hours relay worker (outbound only; fresh home per run; secrets sourced by the shell wrapper):

```bash
set -a; . /root/.config/trp/simhours_relay.env; set +a
HARNESS_HOME=/root/trp_generic/run/<run-name> TRANSPORT=relay BUDGET_USD=2 \
  node dist/src/main.js
```

## What happens to an order

1. **Front door** (`src/frontdoor/`): the Factory contract v1 MCP tools (`describe`,
   `submit_order`, `order_status`, `deliver`) over Streamable HTTP at `/mcp`, with Standard
   Webhooks verification on signed POSTs, a replay guard keyed by `webhook-id`, `submit_order`
   idempotent by `order_id`, and `deliver` idempotent by `(product_id, request_id)`. The Same core
   is dispatched by the **Relay adapter** (`src/relay/`) over `endpoint_inbox_next/ack/reply`:
   `call`, `health`, `webhook` (signed and forwarded to the live product `/webhook`) and `probe`.
2. **Discovery** (`src/discovery/`): a Claude Agent SDK session on `deepseek-flash` (no filesystem
   or shell tools; an in-process MCP server exposing `view`, `list_tools`, `ask_person`, and
   read-only `read_client` for policy pages and practice-copy lookups). Before asking questions the
   harness preloads the practice copy's `policy_list` / `policy_read` pages and authoritative
   cutoffs, and records these observations in the mold as `api_notes` (including response field
   shapes, money units and stale pages). The harness enforces ≤60 questions, ≤500 characters, a
   per-person share, near-duplicate question rejection, logs every exchange verbatim and numbers
   it, and warns when an answer repeats. The agent returns a structured reading (rules with
   citation numbers, facts, api_notes, style, channels, success measures, checklist coverage,
   defaults) via `outputFormat: json_schema`. The harness rejects any citation that is not a real
   logged answer, any missing checklist verdict, and any rule/fact with no supporting answer;
   uncovered areas go back for another round of questions. A change order runs a change-reading
   agent (quotes must be the order's own words).
3. **Scaffold** (`src/product/`, `templates/app-kit/`): a domain-free App Contract v1 kit — health /
   handle / webhook, durable journal with atomic `claim`, generic MCP world client with envelope
   unwrapping and retries, reading-proxy client, `once()` exactly-once effect helper, money parsing
   helpers (`moneyToMinor` for integer minor units and decimal strings, `findMoneyMentions`), and
   placeholder flow. The harness writes `mold/`, `WORLD.md`, `AGENTS.md` (project rules + the
   client's tools with their exact fields + delivery facts + api observations + reply style) and
   `REPO_MAP.md` (exported signatures), and commits them under its own identity with trailers.
4. **Architect** (`src/stages/architect.ts`): a read-only SDK session (`Read/Glob/Grep`, structured
   output) plans small issues in dependency order, one responsibility each, with behaviours and
   tests. The harness validates every rule is delivered and every file is one a builder may change,
   writes the issue files, and commits.
5. **Build loop** (`src/stages/build.ts`): one builder session per product (SDK inside the builder
   container, resumed across issues) implements each issue with `Read/Write/Edit/MultiEdit/Glob/
   Grep/Bash/TodoWrite`. PreToolUse hooks log every call and refuse writes outside
   `src/ test/ README.md docs/ mold/ AGENTS.md`; PostToolUse runs `npm run typecheck` on edits and
   feeds failures back. The harness — not the builder — runs `npm test` in the sandbox; only when
   tests pass and something changed does it commit (`Fixes #n`, trailers), close the issue, and
   refresh `REPO_MAP.md`. Failures go back to the same session with the test output (bounded
   attempts).
6. **Verifier** (`src/stages/verify.ts`): a fresh SDK session with a different context (read-only
   tools plus only `npm test`/`npm run typecheck`/`node --test` Bash) judges every rule of the mold
   against the code and returns structured verdicts and problems. Problems become issues for the
   builder (bounded rounds).
7. **Live change overlay and optional bounded wait**: when a change order is accepted, post-change
   deliveries for that product are answered immediately by whichever version is live (the old one
   until the switch, the new one afterwards), or wait an optional bounded spell (`changeHoldMs`,
   disabled by default) for the change to become active. They are never returned as `deferred` and never queued for internal replay:
   Sim Hours does not redeliver a deferred answer, so it would count that as the final (wrong)
   outcome. The change-reading agent may return a runtime directive (an `after_tool` hook for an
   extra action on the client's systems). The harness-owned world gate sits between every live
   product and the client's world: on a successful tool call it applies active directives
   immediately to the real product's call, so the changed rule takes effect without waiting for a
   full rebuild. When the verified next version is built and switched live, directives are cleared
   and the new version owns the rule. Policy changes use a focused single-issue builder path (no
   new architect round) and verify only the changed rules. Relay `deliver` items run up to 8 at a
   time so several Sim Hours drivers are not serialized behind one delivery.
8. **Release, deploy, change** (`src/product/release.ts`, `src/deploy/`, `src/traffic/`): a release
   is a commit (`git archive`, linked dependencies, `tsc`). A contract smoke test runs before
   traffic: `/health` ok, `/handle` answers a valid response for a sparse delivery, a repeated
   `request_id` returns exactly the first answer. Deployer starts one process per version on a
   locked free port, waits for health, writes the live pointer atomically; the traffic channel
   sends each delivery to the live target once and records the serving version. New products call
   `mark_build_complete`; change orders build `1.x.0`, start beside the old version, switch, call
   `report_change_live` (only `order_id`, `version`, `commit_sha`, `endpoints`), and drain the old
   version behind it. The world gate makes one bounded upstream attempt (6s, no fail-fast circuit);
   the app-kit `World` client owns a ~40s retry budget for transient errors (`world_unavailable`,
   timeouts, 5xx) with the caller's idempotency key, while business refusals and expired tokens stop
   immediately. Transient discovery/order failures are retried automatically with backoff and an
   existing product repository is resumed instead of rebuilding from scratch.

## Capture and local replay

Every worker run writes a complete capture under its `HARNESS_HOME/ledger/`:

- `simhours_items.jsonl` — raw relay items and replies (tokens/secrets redacted)
- `world_calls.jsonl` — every harness/discovery/product world tool call and response (including through the world gate and change directives)
- `delivery_payloads.jsonl` — every delivery's full payload and answer
- `llm_messages.jsonl` — every model request and response body (in addition to `llm_calls.jsonl` usage/cost)

After one Sim Hours attempt, replay that capture locally against a fresh harness home without using
another attempt:

```bash
CAPTURE_HOME=/root/trp_generic/run/<attempt-home> BUDGET_USD=10 \
  node tools/replay-capture/run.mjs
```

The replay serves the captured world calls from a local MCP mock world, replays the captured
order, deliveries, webhooks and change order against the new harness, and writes a new home and
`replay_report.json`. New discovery questions that were never captured get a best-effort recorded
answer; the real Friday world itself is only available inside a Sim Hours run.

Both replay scripts enable the **replay-only LLM cache** (`run/llm-cache/`, override with
`LLM_CACHE_DIR`). Successful model responses are keyed by a normalized request (volatile
metadata/session ids and system-reminder blocks are ignored); an identical request is served
from disk at zero token cost and logged with `"cached": true` in `llm_calls.jsonl`. The real relay
worker never sets `LLM_CACHE_DIR`. Existing captures can seed the cache with:

```bash
node tools/seed-llm-cache.mjs run/<completed-run-home> [run/llm-cache]
```

## The one-model LLM gateway (`src/llm/gateway.ts`)

Every LLM call — SDK sessions, discovery/architect/verifier, and the product reading proxy
(`src/intent/`) — goes through one HTTP gateway on the host speaking Anthropic Messages
(`/v1/messages`, SSE or JSON) and `/v1/models`. It:

- holds the only copy of `DEEPSEEK_API_KEY`; containers get a per-run nonce and the gateway URL;
- forces `model: deepseek-flash` on every upstream request (any model name is rewritten; only
  `deepseek-flash` is advertised and sent) and strips Claude-only request fields;
- streams responses through unchanged while extracting usage (`message_start`/`message_delta`),
  logging each call to `ledger/llm_calls.jsonl` with cost at flash prices;
- checks the budget (worst-case estimate) before every call and the kill file (`state/KILL`).

The builder container (`docker/builder.Dockerfile`) runs on the internal Docker network
`trp-sdk-internal`: it can reach the host gateway at the bridge gateway IP and nothing else (no
route or DNS to the internet), is read-only root, drops capabilities, runs as uid 10001, mounts
only the product directory, the harness `node_modules` read-only and a persisted agent home, and
hides `.git` with an empty tmpfs.

## Lessons from popular coding agents that are built in

- **Claude Code/SDK**: preset coding-agent prompt + `AGENTS.md`; Read-before-Edit, exact-match Edit;
  TodoWrite; auto-compaction + session resume; clean-context verifier/explorer sessions; hooks for
  permission/audit/typecheck; `settingSources: []` and disallowed tools; structured outputs.
- **Aider**: `REPO_MAP.md` (signatures, not implementations) refreshed after each verified issue;
  architect/editor split; commit only after green tests; test-failure repair prompts.
- **SWE-agent**: constrained interfaces — bounded outputs, command timeouts, small file-scoped
  issues, explicit typecheck/test commands.
- **Agentless/SWE-bench**: deterministic harness owns scaffold, test execution, commits, validation
  checks, bounded retries; small issues with explicit acceptance tests.
- **Cursor/Codex/Devin**: durable plan/architecture/AGENTS docs as shared memory; minimal diffs;
  verification steps in the rules; isolation via containers (and clones/worktrees later).
- **Context engineering**: precomputed context (map, world brief, issue, tool schemas), stable
  prompt prefix for provider caching, clipped tool results, structured final answers.

## Known limits

- `npm test` uses a scripted agent driver (no model calls); the live model paths are exercised by
  `npm run doctor` and `DEMO_REAL=1 npm run demo` (and by any real order).
- The app kit is a transport/journal/world-client kit; the product's domain logic is always
  generated by the agents from the mold and the client's tools. A placeholder flow answers
  `rejected` until the builder replaces it.
- There is no local examiner/holdout gate in this alternative (the old harness's examiner and gate
  are Halden-specific). The harness's own gates are: harness-run product tests per issue, an
  independent verifier session per rule, and the contract smoke test before traffic. Sim Hours
  grades the live run.
- Builds are sequential within one builder session; parallel issue waves (clones + integrator)
  are future work.
- The builder image is ~590 MB (it embeds Node 22 and the SDK's bundled Claude Code CLI).
