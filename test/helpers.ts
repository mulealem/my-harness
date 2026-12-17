import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harnessPaths, type HarnessPaths } from "../src/config.js";

export async function tempHome(prefix = "trp-sdk-test-"): Promise<{ home: string; paths: HarnessPaths }> {
  const home = await mkdtemp(join(tmpdir(), prefix));
  return { home, paths: harnessPaths(home) };
}

export async function removeHome(home: string): Promise<void> {
  if (process.env.KEEP_TEST_HOMES === "1") return;
  await rm(home, { recursive: true, force: true }).catch(() => undefined);
}
