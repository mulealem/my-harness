import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * A durable journal shared by every version of the product (DATA_DIR):
 * records by kind and key, and an atomic claim so one effect can be run once.
 */
export class Journal {
  constructor(private readonly dir: string) {}

  private path(kind: string, key: string): string {
    if (!/^[a-z_-]+$/i.test(kind)) throw new Error(`bad journal kind ${kind}`);
    const digest = createHash("sha256").update(key).digest("hex").slice(0, 16);
    const readable = key.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 60);
    return join(this.dir, kind, `${readable}-${digest}.json`);
  }

  async read<T = unknown>(kind: string, key: string): Promise<T | undefined> {
    try {
      return JSON.parse(await readFile(this.path(kind, key), "utf8")) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  async write(kind: string, key: string, value: unknown): Promise<void> {
    const path = this.path(kind, key);
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}-${randomBytes(6).toString("hex")}`;
    await writeFile(tmp, JSON.stringify(value, null, 2));
    await rename(tmp, path);
  }

  /** True only for the first caller for this (kind, key); the file is created exclusively. */
  async claim(kind: string, key: string, value: unknown): Promise<boolean> {
    const path = this.path(kind, key);
    await mkdir(dirname(path), { recursive: true });
    try {
      const handle = await open(path, "wx");
      await handle.writeFile(JSON.stringify(value, null, 2));
      await handle.close();
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
  }
}
