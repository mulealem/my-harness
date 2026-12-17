import { cp, mkdir, readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { PACKAGE_ROOT, type HarnessPaths } from "../config.js";
import { writeTextAtomic } from "../util/fs.js";
import { runOk } from "../util/proc.js";

/**
 * A product's repository: the harness owns every commit (identity and
 * trailers), and issues are markdown files under issues/.
 */
export const TEMPLATE_DIR = join(PACKAGE_ROOT, "templates", "app-kit");
export const PRODUCT_NODE_MODULES = join(PACKAGE_ROOT, "node_modules");
export const HARNESS_GIT_IDENTITY = ["-c", "user.name=TRP Harness", "-c", "user.email=harness@trp-sdk.invalid"];

export interface CommitMeta {
  runId: string;
  orderId?: string;
  stage?: string;
  harness?: string;
  model?: string;
  issue?: number;
}

export interface IssueInput {
  title: string;
  body: string;
  runId: string;
  orderId: string;
  stage?: string;
}

export interface Issue {
  number: number;
  file: string;
  title: string;
  status: "open" | "closed";
}

export class ProductHome {
  readonly dir: string;
  readonly gitConfig: string;

  constructor(
    private readonly paths: HarnessPaths,
    readonly productId: string,
  ) {
    this.dir = join(paths.products, productId);
    this.gitConfig = join(paths.root, "xdg", "git", "config");
  }

  /**
   * Git refuses a repository whose files belong to another user (the builder
   * container runs as uid 10001), even for root. A run-scoped XDG config
   * marks every directory safe and carries the harness commit identity.
   */
  private async prepareGitConfig(): Promise<void> {
    await writeTextAtomic(
      this.gitConfig,
      `[safe]\n\tdirectory = *\n[user]\n\tname = TRP Harness\n\temail = harness@trp-sdk.invalid\n[init]\n\tdefaultBranch = main\n`,
    );
  }

  async exists(): Promise<boolean> {
    return stat(this.dir).then(
      () => true,
      () => false,
    );
  }

  /** A fresh product repository from the domain-free app kit. */
  async createFromKit(opts: { runId: string; orderId: string; clientName: string }): Promise<string> {
    await mkdir(this.paths.products, { recursive: true });
    await cp(TEMPLATE_DIR, this.dir, {
      recursive: true,
      filter: (source) => !source.endsWith("/dist") && !source.endsWith("/node_modules"),
    });
    const pkgPath = join(this.dir, "package.json");
    const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as { name?: string };
    pkg.name = `${this.productId}-app`;
    await writeTextAtomic(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
    await this.prepareGitConfig();
    await this.git("init", "-q");
    await this.git("symbolic-ref", "HEAD", "refs/heads/main");
    return this.commitAll("Scaffold the product from the app kit", {
      runId: opts.runId,
      orderId: opts.orderId,
      stage: "scaffold",
      harness: "app-kit",
    });
  }

  async head(): Promise<string> {
    return (await this.git("rev-parse", "HEAD")).trim();
  }

  async hasChanges(): Promise<boolean> {
    return (await this.git("status", "--porcelain")).trim() !== "";
  }

  async commitAll(subject: string, meta: CommitMeta): Promise<string> {
    await this.git("add", "-A");
    const lines = [subject, ""];
    if (meta.issue !== undefined) lines.push(`Fixes #${meta.issue}`);
    lines.push(`Run: ${meta.runId}`);
    if (meta.orderId) lines.push(`Order: ${meta.orderId}`);
    if (meta.stage) lines.push(`Stage: ${meta.stage}`);
    if (meta.harness) lines.push(`Harness: ${meta.harness}`);
    if (meta.model) lines.push(`Model: ${meta.model}`);
    lines.push("By: TRP Harness <harness@trp-sdk.invalid>");
    await this.git("commit", "-q", "--allow-empty", "-m", lines.join("\n"));
    return this.head();
  }

  /** Opens an issue as a numbered markdown file under issues/. */
  async createIssue(input: IssueInput): Promise<number> {
    const dir = join(this.dir, "issues");
    await mkdir(dir, { recursive: true });
    const number = (await this.issues()).reduce((max, issue) => Math.max(max, issue.number), 0) + 1;
    const file = `${String(number).padStart(3, "0")}-${slug(input.title)}.md`;
    const front = [
      "---",
      `id: ${number}`,
      `title: ${JSON.stringify(input.title)}`,
      "status: open",
      "created_by: harness",
      `run: ${input.runId}`,
      `order: ${input.orderId}`,
      ...(input.stage ? [`stage: ${input.stage}`] : []),
      `created_at: ${new Date().toISOString()}`,
      "---",
      "",
      input.body.trim(),
      "",
    ].join("\n");
    await writeTextAtomic(join(dir, file), front);
    return number;
  }

  async closeIssue(number: number, commit: string): Promise<void> {
    const issue = (await this.issues()).find((candidate) => candidate.number === number);
    if (!issue) throw new Error(`no issue #${number}`);
    const path = join(this.dir, "issues", issue.file);
    const text = await readFile(path, "utf8");
    const closed = text.replace("status: open", "status: closed").replace("---\n\n", `closed_by_commit: ${commit}\nclosed_at: ${new Date().toISOString()}\n---\n\n`);
    await writeTextAtomic(path, closed);
  }

  async issues(): Promise<Issue[]> {
    const dir = join(this.dir, "issues");
    const files = (await readdir(dir).catch(() => [] as string[])).filter((file) => file.endsWith(".md")).sort();
    const issues: Issue[] = [];
    for (const file of files) {
      const text = await readFile(join(dir, file), "utf8");
      const title = /^title: (.*)$/m.exec(text)?.[1];
      const status = /^status: (open|closed)$/m.exec(text)?.[1];
      issues.push({
        number: Number(file.slice(0, 3)),
        file,
        title: title ? (JSON.parse(title) as string) : file.slice(4, -3),
        status: status === "closed" ? "closed" : "open",
      });
    }
    return issues.sort((a, b) => a.number - b.number);
  }

  async issueText(number: number): Promise<string> {
    const issue = (await this.issues()).find((candidate) => candidate.number === number);
    if (!issue) throw new Error(`no issue #${number}`);
    return readFile(join(this.dir, "issues", issue.file), "utf8");
  }

  /** Writes a file inside the product repository (path relative to its root). */
  async writeFile(relative: string, text: string): Promise<void> {
    if (relative.includes("..") || relative.startsWith("/")) throw new Error(`refusing product path ${relative}`);
    await writeTextAtomic(join(this.dir, relative), text.endsWith("\n") ? text : `${text}\n`);
  }

  async readFile(relative: string): Promise<string> {
    return readFile(join(this.dir, relative), "utf8");
  }

  async git(...args: string[]): Promise<string> {
    await this.prepareGitConfig();
    return runOk("git", [...HARNESS_GIT_IDENTITY, ...args], {
      cwd: this.dir,
      env: { ...process.env, XDG_CONFIG_HOME: join(this.paths.root, "xdg") },
    });
  }
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}
