import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Root of this project (dist/src/config.js -> project root). */
export const PACKAGE_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

/** The one model every LLM call in this harness uses. */
export const MODEL = "deepseek-flash";

export const HARNESS_NAME = "trp-sdk-harness";
export const HARNESS_VERSION = "0.1.0";

export const SECRETS_FILE = process.env.TRP_SECRETS ?? "/root/.config/trp/secrets.env";
export const RELAY_ENV_FILE = process.env.TRP_RELAY_ENV ?? "/root/.config/trp/simhours_relay.env";

export interface HarnessPaths {
  root: string;
  state: string;
  ledger: string;
  products: string;
  conversations: string;
  deliveries: string;
  agents: string;
  killFile: string;
}

export function harnessPaths(root = process.env.HARNESS_HOME ?? join(PACKAGE_ROOT, "run")): HarnessPaths {
  const base = resolve(root);
  const state = join(base, "state");
  return {
    root: base,
    state,
    ledger: join(base, "ledger"),
    products: join(base, "products"),
    conversations: join(base, "conversations"),
    deliveries: join(base, "deliveries"),
    agents: join(state, "agents"),
    killFile: join(state, "KILL"),
  };
}

export function budgetUsdFromEnv(fallback = 2): number {
  const raw = Number(process.env.BUDGET_USD ?? process.env.SIMHOURS_BUDGET_USD ?? fallback);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}
