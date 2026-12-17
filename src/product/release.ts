import { mkdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { runOk } from "../util/proc.js";
import { PRODUCT_NODE_MODULES, type ProductHome } from "./home.js";

export interface Release {
  version: string;
  commit: string;
  dir: string;
}

/**
 * A release is a commit: export it with git archive into a directory outside
 * the working tree, link the app kit's dependencies and build it (tsc).
 */
export async function buildRelease(input: { home: ProductHome; version: string; commit: string; releasesDir: string }): Promise<Release> {
  const dir = join(input.releasesDir, input.version);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const tarPath = `${dir}.tar`;
  try {
    await runOk("git", ["-C", input.home.dir, "archive", "--format=tar", "--output", tarPath, input.commit]);
    await runOk("tar", ["-xf", tarPath, "-C", dir]);
    await symlink(PRODUCT_NODE_MODULES, join(dir, "node_modules"), "dir");
    await runOk("npm", ["run", "build"], { cwd: dir, timeoutMs: 180_000 });
  } finally {
    await rm(tarPath, { force: true }).catch(() => undefined);
  }
  return { version: input.version, commit: input.commit, dir };
}

/** 1.0.0, then 1.1.0, 1.2.0 ... */
export function nextVersion(previous?: string): string {
  if (!previous) return "1.0.0";
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(previous);
  if (!match) return `${previous}.1`;
  return `${match[1]}.${Number(match[2]) + 1}.0`;
}
