import { createServer } from "node:net";
import { mkdir, rename, rmdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Ports for this harness's own processes (a different range from the older harness, so both can run tests). */
export const PORT_RANGE: [number, number] = [4500, 4599];

export function portLockPath(): string {
  return process.env.TRP_SDK_PORT_LOCK ?? join(tmpdir(), `trp-sdk-ports-${typeof process.getuid === "function" ? process.getuid() : "user"}.lock`);
}

export function portIsFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
}

export async function findFreePort(range: [number, number] = PORT_RANGE): Promise<number> {
  for (let port = range[0]; port <= range[1]; port++) if (await portIsFree(port)) return port;
  throw new Error(`no free port between ${range[0]} and ${range[1]}`);
}

const HOLD_MS = 5_000;
const STALE_MS = 30_000;

/**
 * Chooses a free port and starts a server on it under a lock shared by every
 * harness of this kind on the machine: probing and releasing lets two
 * processes pick the same port and one server fail with EADDRINUSE.
 */
export async function withLockedPort<T>(start: (port: number) => Promise<T>): Promise<T> {
  const release = await lock();
  let started: Promise<T>;
  try {
    started = start(await findFreePort());
    await Promise.race([settled(started), delay(HOLD_MS)]);
  } finally {
    await release();
  }
  return started;
}

async function lock(): Promise<() => Promise<void>> {
  const path = portLockPath();
  const until = Date.now() + STALE_MS + HOLD_MS;
  const noop = async () => undefined;
  for (;;) {
    try {
      await mkdir(path);
      return () => rmdir(path).catch(() => undefined);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") return noop;
    }
    if (Date.now() > until) return noop;
    const mtime = await stat(path).then((s) => s.mtimeMs, () => 0);
    if (mtime > 0 && Date.now() - mtime > STALE_MS) {
      const aside = `${path}.stale-${process.pid}`;
      await rename(path, aside).catch(() => undefined);
      await rmdir(aside).catch(() => undefined);
      continue;
    }
    await delay(20);
  }
}

function settled(work: Promise<unknown>): Promise<void> {
  return work.then(
    () => undefined,
    () => undefined,
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
