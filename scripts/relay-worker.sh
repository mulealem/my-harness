#!/bin/bash
# Starts this harness as a Sim Hours Relay endpoint worker, with a fresh home.
# Only one worker may consume the endpoint's relay key at a time (old harness or this one).
set -euo pipefail
set -a
. "${TRP_RELAY_ENV:-/root/.config/trp/simhours_relay.env}"
set +a
cd "$(dirname "$0")/.."
export TRANSPORT=relay
export HARNESS_HOME="${HARNESS_HOME:-$(pwd)/run/relay-$(date -u +%Y%m%dT%H%M%S)}"
export BUDGET_USD="${BUDGET_USD:-2}"
export RELAY_URL="${RELAY_URL:-https://simhours.10academy.org/api/mcp/relay}"
mkdir -p "$HARNESS_HOME"
EXISTING="$(pgrep -f '^node dist/src/main\.js$' | head -1 || true)"
if [ -n "$EXISTING" ]; then
  echo "another harness worker is already running (pid $EXISTING); stop it before starting a new run so a stale worker cannot consume the new relay key" >&2
  exit 1
fi
echo "relay worker: home $HARNESS_HOME, budget \$$BUDGET_USD, model deepseek-flash"
exec node dist/src/main.js
