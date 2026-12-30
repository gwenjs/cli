/**
 * A game in which the real `gwen add <kit>` runs, with each real package manager and a registry of
 * this machine. The test files `add-kit*.test.ts` share it: vitest runs them at the same time.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, vi } from "vitest";
import {
  assertNoLinkOut,
  serveNpmPackage,
  writePackage,
  type NpmRegistry,
} from "./npm-registry.js";
import { useCaches } from "./package-managers.js";
import { releaseRegistry, useRegistry } from "./registry-fixture.js";
import { runGwen } from "./run-gwen.js";

const GENERATED = fileURLToPath(new URL("./.generated/add", import.meta.url));
export const KIT = "@me/platformer";
/** Two limits, so a range with a space goes through each package manager. */
export const RANGE = ">=1.0.0 <2.0.0";
export const CONFIG = "export default { modules: [] };\n";
export const MANAGERS = ["pnpm", "npm", "yarn", "bun"] as const;
export type Manager = (typeof MANAGERS)[number];

export const plugin = (name: string, version: string, manifest: Record<string, unknown> = {}) => ({
  name,
  version,
  manifest: { type: "module", exports: { "./module": "./module.js" }, ...manifest },
  files: {
    "module.js": `import { defineGwenModule } from "@gwenjs/kit/module";\nexport default defineGwenModule({ meta: { name: "${name}" }, setup() {} });\n`,
  },
});

export let game: string;
/** The folder of the test: the game, or the workspace of the game. */
export let top: string;
let work: string;
export let npm: NpmRegistry;
let registry: string;

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-kit-"));
  await fs.mkdir(GENERATED, { recursive: true });
  top = await fs.mkdtemp(path.join(GENERATED, "add-kit-"));
  game = top;
  registry = await useRegistry({ modules: [] });
  npm = await serveNpmPackage(
    work,
    plugin("@me/base", "1.0.0"),
    plugin("@me/pad", "1.0.0"),
    plugin("@me/pad", "1.1.0"),
    { ...plugin("@me/pad", "2.0.0"), tag: "integration" },
    plugin("@me/sound", "1.0.0"),
    plugin(KIT, "1.0.0", {
      peerDependencies: { "@me/pad": RANGE, "@me/sound": "^1.0.0" },
      peerDependenciesMeta: { "@me/sound": { optional: true } },
    }),
    plugin("@me/duo", "1.0.0", { peerDependencies: { "@me/pad": RANGE, "@me/wide": "^1.0.0" } }),
    plugin("@me/moved", "1.0.0", { peerDependencies: { "@me/wide": "^1.0.0" } }),
    plugin("@me/moved", "2.0.0", { peerDependencies: { "@me/wide": "^2.0.0" } }),
    plugin("@me/world", "1.0.0", { peerDependencies: { "@me/pad": RANGE } }),
    plugin("@me/adventure", "1.0.0", { peerDependencies: { "@me/world": "^1.0.0" } }),
    plugin("@me/stuck", "1.0.0", { peerDependencies: { "@me/gone": "^1.0.0" } }),
    plugin("@me/schema", "1.0.0"),
    plugin("@me/wide", "1.0.0"),
    plugin("@me/wide", "2.0.0"),
    plugin("@me/holder", "1.0.0", { dependencies: { "@me/schema": "^1.0.0" } }),
    plugin("@me/extra", "1.0.0", { peerDependencies: { "@me/base": "^9.0.0" } }),
    // Of all of these, only `@me/gone` is a reason to refuse it.
    plugin("@me/lost", "1.0.0", {
      peerDependencies: {
        "@me/base": "^1.0.0",
        "@me/schema": "^1.0.0",
        "@me/wide": "^1.0.0",
        "@me/extra": "^1.0.0",
        "@me/gone": "^1.0.0",
      },
      peerDependenciesMeta: { "@me/extra": { optional: true } },
    }),
  );
  useCaches(work);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await npm.close();
  await releaseRegistry(registry);
  await fs.rm(work, { recursive: true, force: true });
  await fs.rm(top, { recursive: true, force: true });
});

/** Replaces the index of the registry of gwen modules, which starts empty. */
export async function useModules(modules: Parameters<typeof useRegistry>[0]["modules"]) {
  await releaseRegistry(registry);
  registry = await useRegistry({ modules });
}

export const read = (file: string) => fs.readFile(path.join(game, file), "utf8");
export const listed = async (): Promise<unknown> =>
  JSON.parse(await read("package.json")).dependencies;
export const versionOf = async (name: string): Promise<unknown> =>
  JSON.parse(await read(`node_modules/${name}/package.json`)).version;

/** A game that `manager` installed, with its lock file. */
export async function start(
  manager: Manager,
  dependencies: Record<string, string> = {},
  more = {},
) {
  const own = { "@me/base": "1.0.0", ...dependencies };
  const manifest = { type: "module", private: true, dependencies: own, ...more };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(game, ".npmrc"), `@me:registry=${npm.url}\n`);
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  // Else pnpm takes the workspace of the cli.
  const packages = "workspaces" in more ? "packages: [pad]\n" : "";
  if (manager === "pnpm") await fs.writeFile(path.join(game, "pnpm-workspace.yaml"), packages);
  await promisify(execFile)(manager, ["install"], { cwd: game });
  await assertNoLinkOut(game);
}

export const FOLDER = { "@me/wide": "file:./wide" };

/** Makes the folder of `FOLDER` in `top`, in a version that the registry does not have. */
export const writeFolder = () => writePackage(path.join(top, "wide"), plugin("@me/wide", "1.5.0"));

/** A game in an npm workspace, whose root lists `@me/base`. */
export async function startInWorkspace(ofRoot = {}, dependencies = {}, workspaces = ["game"]) {
  game = path.join(top, "game");
  await fs.mkdir(game);
  if (workspaces.length > 1) await writePackage(path.join(game, "pad"), plugin("@me/pad", "2.5.0"));
  const workspace = { workspaces, dependencies: { "@me/base": "1.0.0", ...ofRoot } };
  await fs.writeFile(path.join(top, "package.json"), JSON.stringify(workspace));
  await fs.writeFile(path.join(top, ".npmrc"), `@me:registry=${npm.url}\n`);
  const manifest = { name: "game", type: "module", dependencies };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  await promisify(execFile)("npm", ["install"], { cwd: top });
  await assertNoLinkOut(top);
}

/** Runs `gwen add`, and gives what it says on one line. */
export async function add(...args: string[]) {
  const { code, out, error } = await runGwen(game, "add", ...args);
  return { code, said: (out + error).replace(/\s+/g, " ") };
}

export const PAD_OUT_OF_RANGE = { "@me/pad": "2.0.0" };
