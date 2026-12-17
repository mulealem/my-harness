import { join } from "node:path";
import { appendJsonl, ensureDir, readJsonl } from "../util/fs.js";

/**
 * Append-only records: one JSON object per line, one file per kind. Nothing is
 * edited after it is written, so every figure can be recomputed from the files.
 */
export class Ledger {
  constructor(private readonly dir: string) {}

  path(file: string): string {
    return join(this.dir, file);
  }

  async append(file: string, record: Record<string, unknown>): Promise<void> {
    await appendJsonl(this.path(file), { at: new Date().toISOString(), ...record });
  }

  async read<T = Record<string, unknown>>(file: string): Promise<T[]> {
    await ensureDir(this.dir);
    return readJsonl<T>(this.path(file));
  }
}
