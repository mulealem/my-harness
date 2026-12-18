import { join } from "node:path";
import { MODEL } from "../config.js";
import type { HarnessMode, HarnessPaths } from "../config.js";
import type { AgentDriver } from "../agent/driver.js";
import { SdkDriver } from "../agent/driver.js";
import { generateRepoMap } from "../agent/repoMap.js";
import type { Deployer } from "../deploy/deployer.js";
import { applyMoldChanges } from "../discovery/spec.js";
import { renderMold } from "../discovery/spec.js";
import type { ChangeExtraction, Exchange, Mold, WorldSpec } from "../discovery/types.js";
import type { Ledger } from "../ledger/ledger.js";
import { logEvent } from "../util/log.js";
import type { RunResult } from "../util/proc.js";
import { OrderStore, type Order } from "../frontdoor/orders.js";
import { ProductHome } from "../product/home.js";
import { buildRelease, nextVersion, type Release } from "../product/release.js";
import { TrafficChannel } from "../traffic/channel.js";
import { WorldClient } from "../world/client.js";
import { writeJsonAtomic } from "../util/fs.js";
import { runArchitect, savePlan } from "./architect.js";
import { buildIssues } from "./build.js";
import { agentsDoc, issueBody, worldDoc } from "./docs.js";
import { discoverChange, discoverOrder, type DiscoveryOutput } from "./discover.js";
import { smokeRelease } from "./smoke.js";
import { runVerifier } from "./verify.js";
import { STUB_FLOW_SOURCE, STUB_MARKER, isContractCheckWorld } from "./check.js";

export interface PipelineOptions {
  paths: HarnessPaths;
  ledger: Ledger;
  driver: AgentDriver;
  deployer: Deployer;
  traffic: TrafficChannel;
  gatewayUrl: string;
  gatewayToken: string;
  intentUrl?: string;
  relayMode?: boolean;
  publicUrl?: string;
  /** How the product's tests are run (default: the SDK driver's container; tests inject a scripted runner). */
  runProductTests?: (productDir: string) => Promise<RunResult>;
  /** Injectable discovery for tests. */
  discover?: (order: Order, productId: string) => Promise<DiscoveryOutput>;
  changeDiscover?: (order: Order, previous: Mold) => Promise<{ mold: Mold; change: ChangeExtraction }>;
  maxAttempts?: number;
  maxVerifyRounds?: number;
  /** Updates the order store (state, stage, note, release). */
  onOrderUpdate?: (orderId: string, patch: { state?: Order["state"]; stage?: string; note?: string; release?: string }) => void;
  /** Injectable world announcements for tests. */
  announceBuild?: (order: Order, release: Release) => Promise<unknown>;
  reportChangeLive?: (order: Order, release: Release) => Promise<unknown>;
  /** Order pipeline: auto detects a contract-check world; full (when omitted) forces agents; stub is the fast no-op release. */
  mode?: HarnessMode;
}

export class StagePipeline {
  private readonly stubProducts = new Map<string, boolean>();

  constructor(private readonly opts: PipelineOptions) {}

  private paths(): HarnessPaths {
    return this.opts.paths;
  }

  private async runTests(productDir: string): Promise<RunResult> {
    if (this.opts.runProductTests) return this.opts.runProductTests(productDir);
    const driver = this.opts.driver;
    if (driver instanceof SdkDriver) return driver.runInSandbox(productDir, "npm", ["test", "--silent"]);
    throw new Error("no sandbox test runner: the agent driver cannot run commands");
  }

  /** Whether this order takes the fast no-op stub path (only the non-graded Factory contract check). */
  private async useStub(order: Order): Promise<boolean> {
    if (this.opts.mode === "stub") return true;
    if (this.opts.mode !== "auto") return false;
    const productId = order.product_id;
    if (order.kind === "change") {
      const cached = this.stubProducts.get(productId);
      if (cached !== undefined) return cached;
      const home = new ProductHome(this.opts.paths, productId);
      const marker = await home.readFile(STUB_MARKER).catch(() => "");
      this.stubProducts.set(productId, marker !== "");
      return marker !== "";
    }
    if (this.stubProducts.has(productId)) return this.stubProducts.get(productId)!;
    let stub = false;
    try {
      const world = new WorldClient({ url: order.world.mcp_url, token: order.world.factory_token, retries: 0 });
      try {
        stub = isContractCheckWorld(await world.view());
      } finally {
        await world.close();
      }
    } catch {
      stub = false;
    }
    this.stubProducts.set(productId, stub);
    return stub;
  }

  /** Runs one order to a live product (or to a failed state with the reason). */
  async handleOrder(order: Order): Promise<void> {
    try {
      const stub = await this.useStub(order);
      if (order.kind === "new_product") {
        if (stub) await this.newStubProduct(order);
        else await this.newProduct(order);
      } else {
        if (stub) await this.stubChange(order);
        else await this.changeLive(order);
      }
    } catch (error) {
      const note = (error instanceof Error ? error.message : String(error)).replace(/^implement: /, "implement: ");
      this.opts.ledger.append("orders.jsonl", { event: "failed", order_id: order.order_id, order_kind: order.kind, note }).catch(() => undefined);
      this.opts.onOrderUpdate?.(order.order_id, { state: "failed", note });
      logEvent("order_failed", { order_id: order.order_id, product_id: order.product_id, error: note.slice(0, 500) });
      throw error;
    }
  }

  /** Fast release for the Factory contract check: the app kit with the no-op stub flow, no agents. */
  private async newStubProduct(order: Order): Promise<void> {
    const productId = order.product_id;
    this.update(order, { state: "building", stage: "stub-scaffold", note: "creating the stub product repository" });
    const home = new ProductHome(this.opts.paths, productId);
    if (await home.exists()) throw new Error(`${productId} already exists: a new product needs a new product_id`);
    await home.createFromKit({ runId: order.run_id, orderId: order.order_id, clientName: order.client_name });
    await home.writeFile("src/flow.ts", STUB_FLOW_SOURCE);
    await home.writeFile(STUB_MARKER, "stub release for the Factory contract check\n");
    await home.commitAll("Stub flow for the Factory contract check", {
      runId: order.run_id,
      orderId: order.order_id,
      stage: "stub",
      harness: "app-kit",
      model: MODEL,
    });
    this.stubProducts.set(productId, true);

    this.update(order, { state: "testing", stage: "build-release", note: "building stub release 1.0.0" });
    const version = "1.0.0";
    const head = await home.head();
    const release = await buildRelease({ home, version, commit: head, releasesDir: join(this.paths().state, "products", productId, "releases") });
    await this.opts.ledger.append("releases.jsonl", { event: "built", product_id: productId, version, commit: release.commit, run_id: order.run_id, order_id: order.order_id });
    await this.deployAndSmoke(order, home, release);
    await this.opts.deployer.switch(productId, version);
    await this.announceBuild(order, release);
    this.update(order, { state: "live", stage: "deploy", note: `release ${version} live`, release: version });
    await this.opts.ledger.append("stages.jsonl", { stage: "stub-release", outcome: "pass", summary: `stub release ${version} live`, product_id: productId, order_id: order.order_id, run_id: order.run_id });
    await this.opts.ledger.append("orders.jsonl", { event: "live", order_id: order.order_id, order_kind: order.kind, product_id: productId, release: version });
    logEvent("order_live", { order_id: order.order_id, product_id: productId, release: version, stub: true });
  }

  /** Fast change for the Factory contract check: record the order and re-release the same no-op stub. */
  private async stubChange(order: Order): Promise<void> {
    const productId = order.product_id;
    const live = this.opts.deployer.liveVersion(productId);
    if (!live) throw new Error(`${productId} is not live, so there is nothing to change`);
    const home = new ProductHome(this.opts.paths, productId);
    if (!(await home.exists())) throw new Error(`${productId} has no product repository`);
    if (!(await home.readFile(STUB_MARKER).catch(() => ""))) throw new Error(`${productId} is not a stub product`);

    this.update(order, { state: "building", stage: "change", note: "recording the change in the stub product" });
    await home.writeFile(`changes/${order.order_id}.md`, `# Change order ${order.order_id}\n\n${order.request_text}\n`);
    await home.commitAll(`Record change order ${order.order_id} in the stub product`, {
      runId: order.run_id,
      orderId: order.order_id,
      stage: "change",
      harness: "app-kit",
      model: MODEL,
    });
    this.stubProducts.set(productId, true);

    const version = nextVersion(live.version);
    this.update(order, { state: "testing", stage: "build-release", note: `building stub release ${version}` });
    const head = await home.head();
    const release = await buildRelease({ home, version, commit: head, releasesDir: join(this.paths().state, "products", productId, "releases") });
    await this.opts.ledger.append("releases.jsonl", { event: "built", product_id: productId, version, commit: release.commit, run_id: order.run_id, order_id: order.order_id });
    await this.deployAndSmoke(order, home, release);
    const switchedAt = Date.now();
    await this.opts.deployer.switch(productId, version);
    this.update(order, { state: "live", stage: "deploy", note: `release ${version} live`, release: version });
    let reported: { seq?: unknown } | undefined;
    let reportError: string | undefined;
    try {
      reported = (await this.reportChangeLive(order, release)) as { seq?: unknown } | undefined;
    } catch (error) {
      reportError = error instanceof Error ? error.message : String(error);
      logEvent("change_live_report_failed", { order_id: order.order_id, product_id: productId, version, error: reportError.slice(0, 300) });
    }
    await this.opts.ledger.append("releases.jsonl", {
      event: "change_live",
      product_id: productId,
      version,
      previous: live.version,
      commit: release.commit,
      run_id: order.run_id,
      order_id: order.order_id,
      switch_ms: Date.now() - switchedAt,
      seq: reported?.seq,
      ...(reportError ? { report_error: reportError } : {}),
    });
    void this.opts.deployer.drain(productId, live.version).catch((error: unknown) => logEvent("drain_error", { product: productId, version: live.version, error: error instanceof Error ? error.message : String(error) }));
    await this.opts.ledger.append("stages.jsonl", { stage: "stub-change", outcome: "pass", summary: `stub release ${version} live${reportError ? ` (report failed: ${reportError.slice(0, 120)})` : ""}`, product_id: productId, order_id: order.order_id, run_id: order.run_id });
    await this.opts.ledger.append("orders.jsonl", { event: "live", order_id: order.order_id, order_kind: order.kind, product_id: productId, release: version });
    logEvent("order_live", { order_id: order.order_id, product_id: productId, release: version, stub: true });
  }

  private async newProduct(order: Order): Promise<void> {
    const productId = order.product_id;
    this.update(order, { state: "discovering", stage: "discovery", note: "asking the client's people" });
    const discovered = this.opts.discover
      ? await this.opts.discover(order, productId)
      : await discoverOrder({
          order,
          productId,
          conversationsDir: this.opts.paths.conversations,
          gatewayUrl: this.opts.gatewayUrl,
          gatewayToken: this.opts.gatewayToken,
        });
    const { mold, world } = discovered;
    this.opts.ledger.append("stages.jsonl", {
      stage: "discovery",
      role: "discovery-agent",
      outcome: "pass",
      model: MODEL,
      summary: `${mold.rules.length} rules, ${mold.rules.filter((rule) => rule.status === "default").length} defaults, from ${mold.questions_asked} questions`,
      product_id: productId,
      order_id: order.order_id,
      run_id: order.run_id,
    }).catch(() => undefined);

    this.update(order, { state: "building", stage: "scaffold", note: "creating the product repository" });
    const home = new ProductHome(this.opts.paths, productId);
    if (await home.exists()) throw new Error(`${productId} already exists: a new product needs a new product_id`);
    await home.createFromKit({ runId: order.run_id, orderId: order.order_id, clientName: order.client_name });
    await this.writeDiscoveryDocs(home, mold, world, discovered.exchanges);
    await generateRepoMap(home.dir);
    await home.commitAll("Add discovery: mold, world spec and dialogue", {
      runId: order.run_id,
      orderId: order.order_id,
      stage: "discovery",
      harness: "claude-agent-sdk",
      model: MODEL,
    });

    const plan = await runArchitect({ home, mold, world, driver: this.opts.driver, ledger: this.opts.ledger, order });
    await savePlan({ home, mold, plan, ledger: this.opts.ledger, order });

    const open = (await home.issues()).filter((issue) => issue.status === "open").map((issue) => issue.number);
    const built = await buildIssues({
      home,
      order: { run_id: order.run_id, order_id: order.order_id, product_id: productId, client_name: order.client_name },
      ledger: this.opts.ledger,
      driver: this.opts.driver,
      runTests: (dir) => this.runTests(dir),
      issueNumbers: open,
      maxAttempts: this.opts.maxAttempts,
    });
    let session = built.session;
    session = await this.verifyLoop({ home, mold, world, order, productId, session });

    this.update(order, { state: "testing", stage: "build-release", note: "building release 1.0.0" });
    const version = "1.0.0";
    const head = await home.head();
    const release = await buildRelease({ home, version, commit: head, releasesDir: join(this.paths().state, "products", productId, "releases") });
    await this.opts.ledger.append("releases.jsonl", { event: "built", product_id: productId, version, commit: release.commit, run_id: order.run_id, order_id: order.order_id });
    await this.deployAndSmoke(order, home, release);
    await this.opts.deployer.switch(productId, version);
    await this.announceBuild(order, release);
    this.update(order, { state: "live", stage: "deploy", note: `release ${version} live`, release: version });
    await this.opts.ledger.append("orders.jsonl", { event: "live", order_id: order.order_id, order_kind: order.kind, product_id: productId, release: version });
    logEvent("order_live", { order_id: order.order_id, product_id: productId, release: version });
  }

  private async changeLive(order: Order): Promise<void> {
    const productId = order.product_id;
    const live = this.opts.deployer.liveVersion(productId);
    if (!live) throw new Error(`${productId} is not live, so there is nothing to change`);
    const home = new ProductHome(this.opts.paths, productId);
    if (!(await home.exists())) throw new Error(`${productId} has no product repository`);
    const previous = JSON.parse(await home.readFile("mold/mold.json")) as Mold;
    const world = JSON.parse(await home.readFile("world.json")) as WorldSpec;

    this.update(order, { state: "discovering", stage: "discovery", note: "reading the change order" });
    const changed = this.opts.changeDiscover
      ? await this.opts.changeDiscover(order, previous)
      : await discoverChange({
          order,
          previous,
          conversationsDir: this.opts.paths.conversations,
          gatewayUrl: this.opts.gatewayUrl,
          gatewayToken: this.opts.gatewayToken,
        });
    const mold = changed.mold;
    await writeJsonAtomic(join(home.dir, "mold", "mold.json"), mold);
    await home.writeFile("mold/MOLD.md", renderMold(mold));
    await home.commitAll(`Apply change order ${order.order_id}: mold v${mold.version}`, {
      runId: order.run_id,
      orderId: order.order_id,
      stage: "change",
      harness: "claude-agent-sdk",
      model: MODEL,
    });
    const changedIds = [...new Set(changed.change.changes.map((item) => item.rule_id).filter((id) => id !== ""))];
    const addedIds = mold.rules.filter((rule) => rule.source.kind === "change_request" && !previous.rules.some((old) => old.id === rule.id)).map((rule) => rule.id);
    const requiredRuleIds = [...new Set([...changedIds, ...addedIds])];
    this.opts.ledger.append("stages.jsonl", {
      stage: "change-discovery",
      role: "discovery-agent",
      outcome: "pass",
      model: MODEL,
      summary: `${changed.change.changes.length} rule changes: ${requiredRuleIds.join(", ")}; ${changed.change.summary}`,
      product_id: productId,
      order_id: order.order_id,
      run_id: order.run_id,
    }).catch(() => undefined);

    this.update(order, { state: "building", stage: "plan", note: "planning the change" });
    const previousPlan = await home.readFile("docs/PLAN.json").then((text) => JSON.parse(text) as unknown).catch(() => undefined);
    const plan = await runArchitect({
      home,
      mold,
      world,
      driver: this.opts.driver,
      ledger: this.opts.ledger,
      order,
      changedRuleIds: requiredRuleIds,
      previousPlan,
    });
    const saved = await savePlan({ home, mold, plan, ledger: this.opts.ledger, order, change: true });

    const built = await buildIssues({
      home,
      order: { run_id: order.run_id, order_id: order.order_id, product_id: productId, client_name: order.client_name },
      ledger: this.opts.ledger,
      driver: this.opts.driver,
      runTests: (dir) => this.runTests(dir),
      issueNumbers: saved.issues,
      maxAttempts: this.opts.maxAttempts,
    });
    await this.verifyLoop({ home, mold, world, order, productId, session: built.session });

    const version = nextVersion(live.version);
    this.update(order, { state: "testing", stage: "build-release", note: `building release ${version}` });
    const head = await home.head();
    const release = await buildRelease({ home, version, commit: head, releasesDir: join(this.paths().state, "products", productId, "releases") });
    await this.opts.ledger.append("releases.jsonl", { event: "built", product_id: productId, version, commit: release.commit, run_id: order.run_id, order_id: order.order_id });
    await this.deployAndSmoke(order, home, release);
    const switchedAt = Date.now();
    await this.opts.deployer.switch(productId, version);
    this.update(order, { state: "live", stage: "deploy", note: `release ${version} live`, release: version });
    const reported = (await this.reportChangeLive(order, release)) as { seq?: unknown } | undefined;
    await this.opts.ledger.append("releases.jsonl", {
      event: "change_live",
      product_id: productId,
      version,
      previous: live.version,
      commit: release.commit,
      run_id: order.run_id,
      order_id: order.order_id,
      switch_ms: Date.now() - switchedAt,
      seq: reported?.seq,
    });
    // The old version finishes what it has and is stopped behind the report.
    void this.opts.deployer.drain(productId, live.version).catch((error: unknown) => logEvent("drain_error", { product: productId, version: live.version, error: error instanceof Error ? error.message : String(error) }));
    await this.opts.ledger.append("orders.jsonl", { event: "live", order_id: order.order_id, order_kind: order.kind, product_id: productId, release: version });
    logEvent("order_live", { order_id: order.order_id, product_id: productId, release: version });
  }

  private async writeDiscoveryDocs(home: ProductHome, mold: Mold, world: WorldSpec, exchanges: Exchange[]): Promise<void> {
    await writeJsonAtomic(join(home.dir, "mold", "mold.json"), mold);
    await home.writeFile("mold/MOLD.md", renderMold(mold));
    await home.writeFile("mold/DIALOGUE.md", `# The questions and answers behind the mold\n\n${exchanges.map((exchange) => `**[${exchange.n}]** ${exchange.persona_id} was asked "${exchange.question}"\n\n> ${exchange.error ? `(not answered: ${exchange.error})` : exchange.answer}`).join("\n\n")}\n`);
    await writeJsonAtomic(join(home.dir, "world.json"), world);
    await home.writeFile("WORLD.md", worldDoc(world));
    await home.writeFile("AGENTS.md", agentsDoc(mold, world));
  }

  private async deployAndSmoke(order: Order, _home: ProductHome, release: Release) {
    const productId = order.product_id;
    this.update(order, { state: "deploying", stage: "deploy", note: `starting version ${release.version}` });
    const running = await this.opts.deployer.deploy({
      productId,
      version: release.version,
      runId: order.run_id,
      commit: release.commit,
      dir: release.dir,
      env: {
        WORLD_URL: order.world.mcp_url,
        APP_TOKEN: order.world.app_token,
        WEBHOOK_SECRET: order.world.webhook_secret ?? "",
        DATA_DIR: join(this.paths().state, "products", productId, "data"),
        ...(this.opts.intentUrl ? { INTENT_URL: this.opts.intentUrl } : {}),
      },
    });
    const smoke = await smokeRelease(running.baseUrl, release.version);
    if (!smoke.ok) {
      await running.stop(1_000);
      throw new Error(`gate: release ${release.version} failed the contract smoke test: ${smoke.errors.join("; ")}`);
    }
    return running;
  }

  private async announceBuild(order: Order, release: Release): Promise<void> {
    if (this.opts.announceBuild) {
      const answer = (await this.opts.announceBuild(order, release)) as { seq?: unknown } | undefined;
      await this.opts.ledger.append("releases.jsonl", { event: "build_complete", product_id: order.product_id, version: release.version, commit: release.commit, run_id: order.run_id, order_id: order.order_id, seq: answer?.seq });
      return;
    }
    const world = new WorldClient({ url: order.world.mcp_url, token: order.world.factory_token });
    try {
      const publicUrl = this.opts.publicUrl;
      const answer = await world.markBuildComplete(order.order_id, {
        version: release.version,
        product_id: order.product_id,
        commit_sha: release.commit,
        ...(publicUrl
          ? {
              webhook_url: `${publicUrl}/products/${order.product_id}/webhook`,
              endpoints: { health: `${publicUrl}/health` },
            }
          : {}),
      });
      await this.opts.ledger.append("releases.jsonl", {
        event: "build_complete",
        product_id: order.product_id,
        version: release.version,
        commit: release.commit,
        run_id: order.run_id,
        order_id: order.order_id,
        seq: (answer as { seq?: unknown }).seq,
      });
    } finally {
      await world.close();
    }
  }

  private async reportChangeLive(order: Order, release: Release): Promise<unknown> {
    if (this.opts.reportChangeLive) return this.opts.reportChangeLive(order, release);
    const world = new WorldClient({ url: order.world.mcp_url, token: order.world.factory_token });
    try {
      const publicUrl = this.opts.publicUrl;
      return await world.reportChangeLive(order.order_id, release.version, {
        commit_sha: release.commit,
        ...(publicUrl ? { endpoints: { health: `${publicUrl}/health` } } : {}),
      });
    } finally {
      await world.close();
    }
  }

  /** Verifier problems become builder issues, up to maxVerifyRounds; returns the latest builder session. */
  private async verifyLoop(input: { home: ProductHome; mold: Mold; world: WorldSpec; order: Order; productId: string; session?: string }): Promise<string | undefined> {
    let session = input.session;
    const rounds = this.opts.maxVerifyRounds ?? 2;
    for (let round = 1; round <= rounds + 1; round++) {
      this.update(input.order, { state: "testing", stage: "verify", note: `verification round ${round}` });
      const verification = await runVerifier({
        home: input.home,
        mold: input.mold,
        world: input.world,
        driver: this.opts.driver,
        ledger: this.opts.ledger,
        order: { run_id: input.order.run_id, order_id: input.order.order_id, product_id: input.productId },
      });
      const failed = verification.verdicts.filter((verdict) => verdict.status !== "met").map((verdict) => `${verdict.rule_id}:${verdict.status}`);
      await this.opts.ledger.append("stages.jsonl", {
        stage: "verify-result",
        outcome: verification.problems.length === 0 ? "pass" : "fail",
        summary: verification.problems.length === 0 ? `all ${verification.verdicts.length} rules met` : `not met: ${failed.join(", ")}; ${verification.problems.length} problems`,
        product_id: input.productId,
        order_id: input.order.order_id,
        run_id: input.order.run_id,
      });
      if (verification.problems.length === 0 || round > rounds) break;
      const opened: number[] = [];
      for (const problem of verification.problems) {
        const evidence = verification.verdicts.filter((verdict) => problem.rule_ids.includes(verdict.rule_id)).map((verdict) => `- **${verdict.rule_id}** (${verdict.status}): ${verdict.evidence}`);
        const number = await input.home.createIssue({
          title: problem.title,
          body: [
            "## What to fix",
            problem.body.trim(),
            "",
            "## Rules behind it",
            ...input.mold.rules.filter((rule) => problem.rule_ids.includes(rule.id)).map((rule) => `- **${rule.id}**: ${rule.text}`),
            "",
            "## What the verification found",
            ...evidence,
          ].join("\n"),
          runId: input.order.run_id,
          orderId: input.order.order_id,
          stage: "verify",
        });
        opened.push(number);
      }
      await input.home.commitAll(`Open ${opened.length} issues from verification`, {
        runId: input.order.run_id,
        orderId: input.order.order_id,
        stage: "verify",
        harness: "claude-agent-sdk",
        model: MODEL,
      });
      const built = await buildIssues({
        home: input.home,
        order: { run_id: input.order.run_id, order_id: input.order.order_id, product_id: input.productId, client_name: input.order.client_name },
        ledger: this.opts.ledger,
        driver: this.opts.driver,
        runTests: (dir) => this.runTests(dir),
        issueNumbers: opened,
        session,
        maxAttempts: this.opts.maxAttempts,
      });
      session = built.session ?? session;
    }
    return session;
  }

  private update(order: Order, patch: { state?: Order["state"]; stage?: string; note?: string; release?: string }): void {
    this.opts.onOrderUpdate?.(order.order_id, patch);
  }
}
