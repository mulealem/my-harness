import type { Journal } from "./journal.js";
import { WorldError } from "./world.js";

interface EffectRecord<T = unknown> {
  state: "pending" | "done" | "refused";
  result?: T;
  error?: string;
  at: string;
}

/**
 * Runs one effect at most once under `key`, whatever happens: a claim is
 * taken in the journal before the call, and the result is stored with it. A
 * repeat finds the claim and gets the stored result (or a refusal). A claim
 * left pending by an attempt that did not finish is taken over and run again;
 * the world has seen the idempotency key, so the repeat does nothing more.
 */
export async function once<T>(journal: Journal, key: string, run: () => Promise<T>): Promise<T> {
  const claimed = await journal.claim("effect", key, { state: "pending", at: new Date().toISOString() } satisfies EffectRecord);
  if (!claimed) {
    const prior = await journal.read<EffectRecord<T>>("effect", key);
    if (prior?.state === "done") return prior.result as T;
    if (prior?.state === "refused") throw new WorldError("effect_refused", `the world refused ${key} earlier: ${prior.error}`);
  }
  try {
    const result = await run();
    await journal.write("effect", key, { state: "done", result, at: new Date().toISOString() } satisfies EffectRecord<T>);
    return result;
  } catch (error) {
    if (error instanceof WorldError) {
      await journal.write("effect", key, { state: "refused", error: `${error.code}: ${error.message}`, at: new Date().toISOString() });
    }
    throw error;
  }
}
