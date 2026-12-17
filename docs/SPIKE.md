# Phase 0 spike: Claude Agent SDK on deepseek-flash

Date: 2026-12-17. Node v22.17.1, npm 10.9.2, `@anthropic-ai/claude-agent-sdk` 0.3.351 (bundled
Claude Code CLI, `@anthropic-ai/claude-agent-sdk-linux-x64`), `zod` 4, `@modelcontextprotocol/sdk` 1.32.2.

## What was proved

- `tools/smoke-sdk.ts` (host): `query()` with `model: "deepseek-flash"` through our own
  `LlmGateway` proxy (Anthropic `/v1/messages` on the host, DeepSeek key injected there). The agent
  wrote `hello.mjs` with the Write tool, changed 41 to 42 with Edit, ran `node hello.mjs` with Bash,
  answered (`subtype: "success"`, 4 turns, 3.7 s). A second `query()` with `resume: session_id` and
  `outputFormat: {type:"json_schema"}` returned `structured_output {word:"done", number:42,
  file_has_42:true}`. All 5 upstream requests carried model `deepseek-flash`; cost $0.0014.
- `tools/smoke-container.ts`: the same job inside `docker/builder.Dockerfile`
  (`node:22-bookworm-slim` + SDK, user 10001, `--read-only --cap-drop ALL --tmpfs /tmp`), on the
  `--internal` Docker network `trp-sdk-internal`. The container reached the host gateway at the
  bridge gateway IP (`http://172.16.112.1:<port>`, health 200) and could not reach the internet
  (`EAI_AGAIN`). Structured output + tool use worked, session resume worked in a second container
  run with the same `CLAUDE_CONFIG_DIR` volume. No key is in the container environment (only a
  per-run nonce). 6 gateway requests, all `deepseek-flash`, cost $0.0015.

## Exact SDK settings that are needed

- `env`: `ANTHROPIC_BASE_URL=http://<gateway>:<port>`, `ANTHROPIC_AUTH_TOKEN=<nonce>`,
  `ANTHROPIC_API_KEY=<nonce>`, `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_OPUS_MODEL`,
  `ANTHROPIC_DEFAULT_SONNET_MODEL`, `ANTHROPIC_DEFAULT_HAIKU_MODEL`,
  `CLAUDE_CODE_SUBAGENT_MODEL` all `deepseek-flash`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`,
  `DISABLE_TELEMETRY=1`, `CLAUDE_CONFIG_DIR=<persisted dir>`. `options.env` replaces the child
  environment, so spread `process.env` first.
- `settingSources: []` (no user/project settings), `systemPrompt: {type:"preset",
  preset:"claude_code", append}`, `tools: [...]`, `disallowedTools: [...]`,
  `outputFormat: {type:"json_schema", schema}` (draft-07 JSON Schema; validated result on the
  `result` message's `structured_output`), `resume: session_id`, `persistSession: true`.

## Two pitfalls found

1. Running as root, `permissionMode: "bypassPermissions"` with `allowDangerouslySkipPermissions`
   exits: `--dangerously-skip-permissions cannot be used with root/sudo privileges`. Use
   `permissionMode: "default"` + a `PreToolUse` hook (allow/deny per tool call) + `canUseTool`.
2. Bare names in `allowedTools` auto-approve a whole tool before `canUseTool` is consulted (the SDK
   warns `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`). Leave `allowedTools` out and decide every call in a
   `PreToolUse` hook (it supports `permissionDecision: "allow"|"deny"` and `updatedInput`).

## NDJSON runner protocol (`src/sandbox/sdk-runner.mjs`)

The runner reads one JSON job on stdin and writes NDJSON events on stdout: `system` (init only:
session_id, model, cwd), `assistant` (text/tool uses), `tool_pre` (hook decision), `tool_post`,
`typecheck`, `tool_result`, `result` (subtype, structured_output, session_id, usage) and `error`.
