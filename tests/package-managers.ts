/** The package managers of the machine, for the tests that run them. */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

const BIN = fileURLToPath(new URL("../node_modules/.bin", import.meta.url));

/**
 * The PATH without the binaries of the cli. `pnpm test` puts them first, so `yarn` would be the
 * yarn 4 of `writeYarn4`.
 */
export function machinePath(): string {
  const folders = (process.env["PATH"] ?? "").split(path.delimiter);
  return folders.filter((folder) => path.resolve(folder) !== BIN).join(path.delimiter);
}

/** A machine can have no bun or no yarn. In the CI, a package manager that is not there must fail. */
export function isAbsent(manager: string): boolean {
  if (process.env["CI"] !== undefined) return false;
  const env = { ...process.env, PATH: machinePath() };
  return spawnSync(manager, ["--version"], { env }).error !== undefined;
}

/** Gives the package managers their caches in `work`, and the PATH of the machine, for one test. */
export function useCaches(work: string): void {
  const caches = {
    npm_config_cache: "npm",
    npm_config_store_dir: "pnpm",
    // pnpm keeps what a registry said by its port, and a later test can get the same port.
    npm_config_cache_dir: "pnpm-cache",
    YARN_CACHE_FOLDER: "yarn",
    YARN_GLOBAL_FOLDER: "yarn4",
    BUN_INSTALL_CACHE_DIR: "bun",
  };
  for (const [name, folder] of Object.entries(caches)) vi.stubEnv(name, path.join(work, folder));
  vi.stubEnv("PATH", machinePath());
  // Without these, npm asks the public registry.
  vi.stubEnv("npm_config_audit", "false");
  vi.stubEnv("npm_config_update_notifier", "false");
}
