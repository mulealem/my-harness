import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { harnessPaths } from "./config.js";

/** Writes state/KILL; the LLM gateway refuses every call after it, so the run stops before its next model call. */
const paths = harnessPaths();
const reason = process.argv.slice(2).join(" ") || "stopped with npm run kill";
await mkdir(dirname(paths.killFile), { recursive: true });
await writeFile(paths.killFile, `${new Date().toISOString()} ${reason}\n`);
console.log(`kill file written: ${paths.killFile}`);
