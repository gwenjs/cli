/**
 * `gwen add` in a game that is one package of a workspace: the real command, with each real package
 * manager and a registry of this machine.
 */

import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertNoLinkOut, serveNpmPackage, type NpmRegistry } from "../npm-registry.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated", import.meta.url));
const CONFIG = "export default { modules: [] };\n";
const PAD =
  'import { defineGwenModule } from "@gwenjs/kit/module";\nexport default defineGwenModule({ meta: { name: "@me/pad" }, setup() {} });\n';

let top: string;
let game: string;
let work: string;
let npm: NpmRegistry;
let registry: string;

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-workspace-"));
  await fs.mkdir(GENERATED, { recursive: true });
  top = await fs.mkdtemp(path.join(GENERATED, "add-workspace-"));
  game = path.join(top, "games/one");
  registry = await useRegistry({ modules: [] });
  const manifest = { type: "module", exports: { "./module": "./module.js" } };
  const pad = { name: "@me/pad", version: "1.0.0", manifest, files: { "module.js": PAD } };
  npm = await serveNpmPackage(work, pad, { ...pad, name: "@me/base" });
  const caches = {
    npm_config_cache: "npm",
    npm_config_store_dir: "pnpm",
    YARN_CACHE_FOLDER: "yarn",
    BUN_INSTALL_CACHE_DIR: "bun",
  };
  for (const [name, folder] of Object.entries(caches)) vi.stubEnv(name, path.join(work, folder));
  // Without these, npm asks the public registry.
  vi.stubEnv("npm_config_audit", "false");
  vi.stubEnv("npm_config_update_notifier", "false");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await npm.close();
  await releaseRegistry(registry);
  await fs.rm(work, { recursive: true, force: true });
  await fs.rm(top, { recursive: true, force: true });
});

const read = (...file: string[]) => fs.readFile(path.join(...file), "utf8");

/** A workspace that `manager` installed, with the lock file at its root. */
async function start(manager: string, bunfig = "") {
  await fs.mkdir(game, { recursive: true });
  const root = { name: "root", private: true, workspaces: ["games/*"] };
  await fs.writeFile(path.join(top, "package.json"), JSON.stringify(root));
  await fs.writeFile(path.join(top, ".npmrc"), `@me:registry=${npm.url}\n`);
  await fs.writeFile(path.join(top, "bunfig.toml"), bunfig);
  if (manager === "pnpm") {
    await fs.writeFile(path.join(top, "pnpm-workspace.yaml"), 'packages: ["games/*"]\n');
  }
  const dependencies = { "@me/base": "1.0.0" };
  const one = { name: "one", version: "1.0.0", type: "module", dependencies };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(one));
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  await promisify(execFile)(manager, ["install"], { cwd: top });
  await assertNoLinkOut(top);
}

/** The lock files of the workspace, from its root. */
async function locks() {
  const names = /^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/;
  const files = await fs.readdir(top, { recursive: true });
  return files.filter((file) => names.test(path.basename(file)) && !file.includes("node_modules"));
}

describe("gwen add in a game of a workspace", { timeout: 60_000 }, () => {
  it.each([
    { manager: "pnpm", lock: "pnpm-lock.yaml" },
    { manager: "yarn", lock: "yarn.lock" },
    { manager: "bun", lock: "bun.lock" },
    { manager: "bun", lock: "bun.lockb", bunfig: "[install]\nsaveTextLockfile = false\n" },
    { manager: "npm", lock: "package-lock.json" },
  ])("installs with $manager when the root has $lock", async ({ manager, lock, bunfig }) => {
    if (process.env["CI"] === undefined && spawnSync(manager, ["--version"]).error) return;
    await start(manager, bunfig);
    expect(await locks()).toEqual([lock]);
    const root = await read(top, "package.json");

    const { code } = await runGwen(game, "add", "@me/pad");

    expect(await locks()).toEqual([lock]);
    expect(await read(top, lock)).toContain("@me/pad");
    expect(JSON.parse(await read(game, "package.json"))).toHaveProperty([
      "dependencies",
      "@me/pad",
    ]);
    expect(await read(top, "package.json")).toBe(root);
    expect(await read(game, "gwen.config.ts")).toContain("pad()");
    expect(code).toBe(0);
  });
});
