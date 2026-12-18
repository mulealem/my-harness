/**
 * Seeds the replay-only LLM response cache from a previously captured
 * HARNESS_HOME/ledger/llm_messages.jsonl (or from the file directly).
 *
 * Usage:
 *   node tools/seed-llm-cache.mjs <capture-home-or-llm-messages.jsonl> [cache-dir]
 *
 * The cache key matches src/llm/cache.ts (volatile metadata/system-reminder
 * blocks are ignored). Existing cache entries are kept.
 */
import { createReadStream, existsSync } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { requestCacheKey } from "../dist/src/llm/cache.js";

const inputArg = process.argv[2];
if (!inputArg) {
  console.error("usage: node tools/seed-llm-cache.mjs <capture-home-or-llm_messages.jsonl> [cache-dir]");
  process.exit(2);
}
let file = resolve(inputArg);
if ((await stat(file).catch(() => undefined))?.isDirectory()) file = join(file, "ledger", "llm_messages.jsonl");
if (!existsSync(file)) {
  console.error(`no capture file at ${file}`);
  process.exit(2);
}
const cacheDir = resolve(process.argv[3] ?? join(process.cwd(), "run", "llm-cache"));
await mkdir(cacheDir, { recursive: true });

let total = 0;
let seeded = 0;
let skipped = 0;
const lines = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
for await (const line of lines) {
  if (!line.trim()) continue;
  total++;
  let row;
  try {
    row = JSON.parse(line);
  } catch {
    skipped++;
    continue;
  }
  if (row.status !== 200 || typeof row.response !== "string" || row.response === "" || row.response.length >= 4 * 1024 * 1024) {
    skipped++;
    continue;
  }
  const body = row.request;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    skipped++;
    continue;
  }
  const request = { ...body, model: row.model ?? body.model };
  delete request.thinking;
  delete request.output_config;
  const key = requestCacheKey(request);
  const target = join(cacheDir, `${key}.json`);
  if (existsSync(target)) {
    skipped++;
    continue;
  }
  await writeFile(target, JSON.stringify({ status: 200, stream: row.stream === true, response: row.response, usage: row.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }));
  seeded++;
}
console.log(JSON.stringify({ file: dirname(file), cache_dir: cacheDir, total, seeded, skipped }));
