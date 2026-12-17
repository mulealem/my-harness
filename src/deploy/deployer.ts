import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { logEvent } from "../util/log.js";
import { withLockedPort } from "../util/ports.js";
import { writeJsonAtomic } from "../util/fs.js";
import type { HarnessPaths } from "../config.js";
import type { TargetVersion } from "../traffic/channel.js";

export interface DeploySpec {
  productId: string;
  version: string;
  runId: string;
  commit?: string;
  dir: string;
  command?: string[];
  env?: Record<string, string>;
  startupTimeoutMs?: number;
}

export class RunningVersion implements TargetVersion {
  inFlight = 0;
  exited = false;
  stopping = false;
  readonly startedAt = new Date().toISOString();
  readonly key: string;

  constructor(
    readonly spec: DeploySpec,
    readonly port: number,
    readonly child: ChildProcess,
  ) {
    this.key = `${spec.productId}@${spec.version}`;
  }

  get version(): string {
    return this.spec.version;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async healthy(): Promise<boolean> {
    if (this.exited) return false;
    try {
      const response = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(2_000) });
      return response.ok && ((await response.json()) as { ok?: boolean }).ok === true;
    } catch {
      return false;
    }
  }

  async stop(graceMs = 2_000): Promise<void> {
    this.stopping = true;
    if (this.exited) return;
    this.child.kill("SIGTERM");
    for (let waited = 0; waited < graceMs && !this.exited; waited += 50) await delay(50);
    if (!this.exited) this.child.kill("SIGKILL");
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Runs one process per version of a product, and keeps which version is live. */
export class Deployer {
  private readonly running = new Map<string, RunningVersion>();
  private readonly live = new Map<string, RunningVersion>();

  constructor(private readonly paths: HarnessPaths) {}

  private stateDir(productId: string): string {
    return join(this.paths.state, "products", productId);
  }

  async deploy(spec: DeploySpec): Promise<RunningVersion> {
    const existing = this.running.get(`${spec.productId}@${spec.version}`);
    if (existing && !existing.exited) return existing;

    return withLockedPort(async (port) => {
      const command = spec.command ?? ["dist/src/server.js"];
      const logPath = join(this.stateDir(spec.productId), "logs", `${spec.version}.log`);
      await mkdir(join(this.stateDir(spec.productId), "logs"), { recursive: true });
      const output = await open(logPath, "a");
      const child = spawn(process.execPath, command, {
        cwd: spec.dir,
        env: { ...process.env, ...spec.env, PORT: String(port), APP_VERSION: spec.version },
        stdio: ["ignore", output.fd, output.fd],
      });
      child.on("exit", (code, signal) => {
        version.exited = true;
        logEvent("version_exited", { product: spec.productId, version: spec.version, code, signal });
        void output.close();
      });
      const version = new RunningVersion(spec, port, child);
      this.running.set(version.key, version);
      const until = Date.now() + (spec.startupTimeoutMs ?? 30_000);
      while (Date.now() < until) {
        if (version.exited) throw new Error(`version ${spec.version} of ${spec.productId} exited before it was healthy (see ${logPath})`);
        if (await version.healthy()) {
          logEvent("version_started", { product: spec.productId, version: spec.version, port, commit: spec.commit });
          return version;
        }
        await delay(100);
      }
      await version.stop(500);
      this.running.delete(version.key);
      throw new Error(`version ${spec.version} of ${spec.productId} did not answer its health check in time (see ${logPath})`);
    });
  }

  /** Makes a running version the one that takes the product's traffic. */
  async switch(productId: string, version: string): Promise<RunningVersion> {
    const next = this.get(productId, version);
    if (!next || next.exited) throw new Error(`cannot switch ${productId} to ${version}: it is not running`);
    const previous = this.live.get(productId);
    this.live.set(productId, next);
    await writeJsonAtomic(join(this.stateDir(productId), "live.json"), {
      version,
      commit: next.spec.commit,
      run_id: next.spec.runId,
      since: new Date().toISOString(),
      previous: previous?.version,
    });
    logEvent("version_live", { product: productId, version, previous: previous?.version });
    return next;
  }

  target(productId: string): RunningVersion | undefined {
    const live = this.live.get(productId);
    return live && !live.exited ? live : undefined;
  }

  liveVersion(productId: string): RunningVersion | undefined {
    return this.target(productId);
  }

  get(productId: string, version: string): RunningVersion | undefined {
    return this.running.get(`${productId}@${version}`);
  }

  runningVersions(productId: string): RunningVersion[] {
    return [...this.running.values()].filter((v) => v.spec.productId === productId && !v.exited);
  }

  /** Waits for the version's in-flight deliveries to finish (up to graceMs), then stops it. */
  async drain(productId: string, version: string, graceMs = 100_000): Promise<void> {
    const target = this.get(productId, version);
    if (!target) return;
    const until = Date.now() + graceMs;
    while (target.inFlight > 0 && Date.now() < until) await delay(50);
    await target.stop(2_000);
    this.running.delete(target.key);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.running.values()].map((version) => version.stop(1_000)));
    this.running.clear();
    this.live.clear();
  }
}

/** Removes a release directory after a failed build. */
export async function cleanRelease(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}
