# Design notes: the Claude Agent SDK alternative

## Why this exists

The older harness (`/root/trp_week_2`) is tuned to the Halden returns desk: its product template
knows tickets, orders and payments tools; its examiner and mock world are returns-specific; and
its agent loop is ours. The upcoming work needs a harness that can build for any client world and
any contract, on a Claude Agent SDK runtime, with a single model (`deepseek-flash`). This project
is that alternative, built fresh and sharing only the external protocols.

## Boundary: kernel vs scenario

- **Kernel (scenario-free):** `src/frontdoor`, `src/relay`, `src/world`, `src/intent`,
  `src/llm/gateway`, `src/sandbox`, `src/agent`, `src/deploy`, `src/traffic`, `src/product`,
  `src/ledger`, `src/stages/*` orchestration, `templates/app-kit`.
- **Scenario, produced at run time:** the mold (rules/facts/style/coverage/defaults), the world
  spec (people, brief, tools with input schemas), architecture and issues, and every line of the
  generated product's domain logic. Nothing in the kernel names a domain.

## Agent roles and why each is a separate session

| Role | Runtime | Tools | Context | Output |
|---|---|---|---|---|
| Discovery | SDK in-process MCP world tools | `view`, `list_tools`, `ask_person` only | fresh per order | `Extraction` JSON schema, then checked against the transcript |
| Architect | SDK on host | `Read`, `Glob`, `Grep` | fresh per plan | `Plan` JSON schema, validated against the mold |
| Builder | SDK inside the builder container | `Read/Write/Edit/MultiEdit/Glob/Grep/Bash/TodoWrite` | resumed across issues; reset on failure | text summary; harness runs tests and commits |
| Verifier | SDK inside the builder container | `Read/Glob/Grep/Bash` (only verification commands) | fresh (never the builder's transcript) | verdicts + problems JSON schema |

Context isolation (verifier vs builder; discovery with no shell) is the subagent lesson applied
at the role level. Same model everywhere: independence comes from clean context and deterministic
checks, not from a second model.

## Checks the harness owns (not the model)

- Transcript: limits (60 questions, 500 chars), known people, no repeat question to one person.
- Reading: citations must exist and be real answers; checklist verdicts complete; covered cites an
  answer; change quotes must be in the change order's words.
- Plan: rule coverage, allowed file paths, issue size (≤6 behaviours).
- Build: `npm test` in the sandbox after every builder turn; commit only on green + changes; issue
  close; repo map refresh; commit trailers.
- Verify: every mold rule has one verdict; unmet rules must have a problem; problems become issues.
- Release: contract smoke before traffic; health check before switch; never announce/deploy on
  failure.

## Data and control flow

```
Sim Hours relay/HTTP ──► Frontdoor (orders) ──► StagePipeline
                                               │
              discovery agent (SDK + world MCP tools)
                                               │ mold + world spec
                         scaffold (app-kit) ── AGENTS.md / WORLD.md / REPO_MAP.md
                                               │
              architect (SDK read-only) ── plan ──► issues on disk (git)
                                               │
              builder (SDK in container, gateway nonce) ◄── tests (harness, in container)
                                               │ green commit per issue
              verifier (SDK fresh context) ── problems ──► more issues (bounded)
                                               │
              release (git archive + tsc) ── deploy (port lock) ── smoke ── switch
                                               │
                         traffic channel ◄── deliveries / webhooks
```

## Single-model gateway

All SDK subprocesses are pointed at `ANTHROPIC_BASE_URL` = gateway (host loopback for host roles,
docker bridge IP for the container), with max-turns/model-alias env all `deepseek-flash` and a
per-run nonce in place of a key. The gateway rewrites `model` to `deepseek-flash`, rejects other
callers, meters usage from SSE/JSON, writes `ledger/llm_calls.jsonl`, enforces the budget and kill
file. The product's `IntentReader` calls the same gateway through `src/intent/proxy.ts`.

## Pitfalls already handled in this codebase

- Root cannot use `--dangerously-skip-permissions`; permissions are decided by PreToolUse hooks
  (allow/deny per call) with `permissionMode: "default"` + `canUseTool` fallback.
- Bare `allowedTools` entries shadow `canUseTool`; the builder gets no bare allow-list and every
  call passes a hook that logs and enforces the write allow-list.
- An internal Docker network has no external route but containers reach the host at the bridge
  gateway IP; the gateway listens on `0.0.0.0` with nonce auth.
- A child `node --test` inherits `NODE_TEST_*` and skips its files; the harness's sandbox tests run
  in a container, and test helpers strip those variables for host runs.
- `node_modules` in `.gitignore` must not carry a trailing slash: a symlinked `node_modules` is
  not a directory to git and would otherwise be committed and exported into releases.
- Delivery payloads may carry only ids; the model kit's `AGENTS.md` states this and gives the exact
  tool fields and units, so a generated product reads the rest through the right tool.

## Deferred

- Parallel issue waves (clones/worktrees with an integrator), examiner/holdout checks generated
  per scenario, local rehearsal/scoring (the scripted test + demo world cover genericity instead).
