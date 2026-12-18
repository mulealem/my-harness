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
export HARNESS_MODE="${HARNESS_MODE:-auto}"
mkdir -p "$HARNESS_HOME"
echo "relay worker: home $HARNESS_HOME, mode $HARNESS_MODE, budget \$$BUDGET_USD, model deepseek-flash"
exec node dist/src/main.js
