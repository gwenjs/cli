/**
 * `gwen add` in a game that is one package of a workspace: the real command, with each real package
 * manager and a registry of this machine.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertNoLinkOut, serveNpmPackage, writeYarn4, type NpmRegistry } from "../npm-registry.js";
import { isAbsent, useCaches } from "../package-managers.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));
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
  useCaches(work);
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
  const dependencies = { "@me/base": "1.0.0" };
  // pnpm has its own file for the list.
  const list = manager === "pnpm" ? {} : { workspaces: ["games/*"] };
  const root = { name: "root", private: true, ...list, dependencies };
  await fs.writeFile(path.join(top, "package.json"), JSON.stringify(root));
  for (const dir of [top, game]) {
    await fs.writeFile(path.join(dir, ".npmrc"), `@me:registry=${npm.url}\n`);
  }
  await fs.writeFile(path.join(top, "bunfig.toml"), bunfig);
  if (manager === "pnpm") {
    await fs.writeFile(path.join(top, "pnpm-workspace.yaml"), 'packages: ["games/*"]\n');
  }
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
  const found = files.filter((file) => names.test(path.basename(file)));
  return found.filter((file) => !file.includes("node_modules")).sort();
}

describe("gwen add in a game of a workspace", { timeout: 60_000 }, () => {
  it.for([
    { manager: "pnpm", lock: "pnpm-lock.yaml" },
    { manager: "yarn", lock: "yarn.lock" },
    { manager: "bun", lock: "bun.lock" },
    { manager: "bun", lock: "bun.lockb", bunfig: "[install]\nsaveTextLockfile = false\n" },
    { manager: "npm", lock: "package-lock.json" },
  ])(
    "installs with $manager when the root has $lock",
    async ({ manager, lock, bunfig }, { skip }) => {
      skip(isAbsent(manager));
      await start(manager, bunfig);
      expect(await locks()).toEqual([lock]);
      const root = await read(top, "package.json");

      const { code, out } = await runGwen(game, "add", "@me/pad");

      expect(out).toContain(
        `Installing @me/pad with ${manager}, as ${path.join(top, lock)} says …`,
      );
      expect(await locks()).toEqual([lock]);
      expect(await read(top, lock)).toContain("@me/pad");
      expect(JSON.parse(await read(game, "package.json"))).toHaveProperty([
        "dependencies",
        "@me/pad",
      ]);
      expect(await read(top, "package.json")).toBe(root);
      expect(await read(game, "gwen.config.ts")).toContain("pad()");
      expect(code).toBe(0);
    },
  );

  it.for(["pnpm", "yarn", "yarn 4", "bun", "npm"])(
    "%s: a peer of the game that the root installs is not added to the game",
    async (each, { skip }) => {
      const [manager = "", isYarn4] = each.split(" ");
      skip(isAbsent(manager));
      vi.stubEnv("YARN_ENABLE_IMMUTABLE_INSTALLS", "false");
      if (isYarn4) await writeYarn4(top, npm.url);
      await start(manager);
      const root = JSON.parse(await read(top, "package.json"));
      const one = JSON.parse(await read(game, "package.json"));
      const pad = { "@me/pad": "1.0.0" };
      const own = { ...one, peerDependencies: pad };
      const dependencies = { ...root.dependencies, ...pad };
      await fs.writeFile(path.join(top, "package.json"), JSON.stringify({ ...root, dependencies }));
      await fs.writeFile(path.join(game, "package.json"), JSON.stringify(own));

      const { code } = await runGwen(game, "add", "@me/pad");

      expect(code).toBe(0);
      expect(await read(top, "node_modules/@me/pad/package.json")).toContain("1.0.0");
      expect(JSON.parse(await read(game, "package.json"))).toEqual(own);
      expect(await read(game, "gwen.config.ts")).toContain("pad()");
    },
  );

  it.for(["pnpm", "yarn", "yarn 4", "bun", "npm"])(
    "%s: the game is the root of its workspace",
    async (each, { skip }) => {
      const [manager = "", isYarn4] = each.split(" ");
      skip(isAbsent(manager));
      vi.stubEnv("YARN_ENABLE_IMMUTABLE_INSTALLS", "false");
      if (isYarn4) await writeYarn4(top, npm.url);
      // With one pattern only, pnpm does not ask if the root is the right place.
      const patterns = ["games/*", "apps/*"];
      const workspaces = manager === "pnpm" ? {} : { workspaces: patterns };
      const own = { name: "root", private: true, type: "module", ...workspaces };
      const files = {
        ".npmrc": `@me:registry=${npm.url}\n`,
        "package.json": JSON.stringify({ ...own, dependencies: { "@me/base": "1.0.0" } }),
        "gwen.config.ts": CONFIG,
        ...(manager === "pnpm"
          ? { "pnpm-workspace.yaml": `packages: ${JSON.stringify(patterns)}\n` }
          : {}),
      };
      for (const [name, text] of Object.entries(files)) {
        await fs.writeFile(path.join(top, name), text);
      }
      await promisify(execFile)(manager, ["install"], { cwd: top });
      await assertNoLinkOut(top);

      const { code, out, error } = await runGwen(top, "add", "@me/pad");

      expect(out + error).not.toContain("[error]");
      expect(code).toBe(0);
      expect(await read(top, "node_modules/@me/pad/package.json")).toContain("1.0.0");
      expect(JSON.parse(await read(top, "package.json"))).toEqual({
        ...own,
        dependencies: { "@me/base": "1.0.0", "@me/pad": "^1.0.0" },
      });
      expect(await read(top, "gwen.config.ts")).toContain("pad()");
    },
  );

  describe("that does not list the game", () => {
    beforeEach(() => {
      game = path.join(top, "other/one");
    });

    it.for([
      { manager: "pnpm", after: ["pnpm-lock.yaml"] },
      { manager: "yarn", after: ["yarn.lock", "other/one/yarn.lock"] },
      { manager: "bun", after: ["bun.lock", "other/one/bun.lock"] },
      { manager: "npm", after: ["package-lock.json", "other/one/package-lock.json"] },
    ])(
      "$manager installs in the game, and keeps the package.json of the root",
      async ({ manager, after }, { skip }) => {
        skip(isAbsent(manager));
        await start(manager);
        const root = await read(top, "package.json");

        const { code } = await runGwen(game, "add", "@me/pad");

        expect(await locks()).toEqual(after.sort());
        const ofRoot = await read(top, after[0] ?? "");
        expect(ofRoot.includes("other/one")).toBe(manager === "pnpm");
        expect(await read(game, "node_modules/@me/pad/package.json")).toContain("1.0.0");
        expect(await read(top, "package.json")).toBe(root);
        expect(code).toBe(0);
      },
    );

    it.for([
      { manager: "pnpm", marker: "pnpm-workspace.yaml", lock: "pnpm-lock.yaml" },
      { manager: "yarn", lock: "yarn.lock" },
      { manager: "yarn 4", marker: "yarn.lock", lock: "yarn.lock" },
      { manager: "bun", lock: "bun.lock" },
      { manager: "npm", lock: "package-lock.json" },
    ])(
      "a game apart, with its own $lock of $manager: changes nothing above",
      async (each, { skip }) => {
        const [command = "", isYarn4] = each.manager.split(" ");
        skip(isAbsent(command));
        vi.stubEnv("YARN_ENABLE_IMMUTABLE_INSTALLS", "false");
        if (isYarn4) await writeYarn4(top, npm.url);
        await start(isYarn4 ? "yarn" : "pnpm");
        if (each.marker) await fs.writeFile(path.join(game, each.marker), "");
        await promisify(execFile)(command, ["install"], { cwd: game });
        const above = isYarn4 ? "yarn.lock" : "pnpm-lock.yaml";
        const root = await read(top, above);

        const { code, out } = await runGwen(game, "add", "@me/pad");

        expect(out).toContain("Installing @me/pad …");
        expect(await read(game, each.lock)).toContain("@me/pad");
        expect(await read(top, above)).toBe(root);
        expect(await locks()).toEqual([`other/one/${each.lock}`, above]);
        expect(code).toBe(0);
      },
    );

    it("yarn 4 refuses the game: the command says why, and changes nothing", async ({ skip }) => {
      skip(isAbsent("yarn"));
      vi.stubEnv("YARN_ENABLE_IMMUTABLE_INSTALLS", "false");
      await writeYarn4(top, npm.url);
      await start("yarn");
      const manifest = await read(game, "package.json");

      const { code, out, error } = await runGwen(game, "add", "@me/pad");

      expect(out + error).toContain("you forgot to list other/one in its workspace configuration");
      expect(await locks()).toEqual(["yarn.lock"]);
      expect(await read(game, "package.json")).toBe(manifest);
      expect(await read(game, "gwen.config.ts")).toBe(CONFIG);
      expect(code).toBe(1);
    });
  });
});
