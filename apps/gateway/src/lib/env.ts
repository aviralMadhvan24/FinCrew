/**
 * Environment loading.
 *
 * `import "dotenv/config"` resolves `.env` against the *current working
 * directory*, which for `pnpm -C apps/gateway <script>` is the app folder — so
 * the repo-root `.env` that the README and `.env.example` describe was silently
 * ignored. This module loads both, root first, then any app-local override.
 *
 * Import it before anything that reads `process.env`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const appRoot = path.resolve(here, "../..");

/** Files in load order. Later files do not override values already set. */
const candidates = [
  path.join(repoRoot, ".env"),
  path.join(appRoot, ".env"),
  path.join(appRoot, ".env.local"),
];

export const loadedEnvFiles: string[] = [];

for (const file of candidates) {
  if (!fs.existsSync(file)) continue;
  // override: false — a real environment variable always wins over a file, and
  // the root .env wins over an app-local one.
  dotenv.config({ path: file, override: false });
  loadedEnvFiles.push(file);
}

export function describeEnvSources(): string {
  if (loadedEnvFiles.length === 0) return "no .env file found (using process environment only)";
  return loadedEnvFiles.map((file) => path.relative(repoRoot, file) || file).join(", ");
}
