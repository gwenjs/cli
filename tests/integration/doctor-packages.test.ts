/**
 * The `packages of the modules` check of `gwen doctor`: the real command, in games with packages
 * that do not go together. The last tests run the commands that it gives, with each package manager.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeModuleGame } from "../module-game.js";
import {
  assertNoLinkOut,
  serveNpmPackage,
  writePackage,
  type FixturePackage,
} from "../npm-registry.js";
import { isAbsent, machinePath } from "../package-managers.js";
import { KIT as PLATFORMER, optionalPackages } from "../optional-kits.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));
const PASSED = "✓ packages of the modules: ";
const FAILED = "✗ packages of the modules: ";
const NOT_CHECKED = "✗ contract requirements satisfied: not checked, the packages above come first";
/** The game of these tests is in the workspace of the cli, which has a lock file of pnpm. */
const repair = (...commands: string[]) =>
  ["\n    To repair, run:", ...commands].join("\n      ") + "\n";
const INSTALL_1 = repair('pnpm add "@me/pad@^1.0.0"');

const code = (name: string, body = "setup() {}") =>
  `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({ meta: { name: "${name}" }, ${body} });`;

/** A module that brings each package of `brings`, and has it in its `peerDependencies`. */
function pack(name: string, brings: Record<string, string> = {}, more = {}, version = "1.0.0") {
  const names = Object.keys(brings);
  const imports = names.map((each, index) => `import b${index} from "${each}/module";\n`);
  const slots = `modules: () => ({ ${names.map((_, index) => `s${index}: b${index}()`)} }), setup() {}`;
  const manifest = { type: "module", exports: { "./module": "./module.js" }, ...more };
  return {
    name,
    version,
    manifest: { peerDependencies: brings, ...manifest },
    files: { "module.js": imports.join("") + code(name, names.length > 0 ? slots : undefined) },
  };
}

const PAD = pack("@me/pad");
const PAD_2 = pack("@me/pad", {}, {}, "2.0.0");
const KIT = pack("@me/kit", { "@me/pad": "^1.0.0" });
const TOP = pack("@me/top", { "@me/kit": "^1.0.0" });
/** A package that asks for another one, and does not bring it. */
const asking = (name: string, peer: string, more = {}) =>
  pack(name, {}, { peerDependencies: { [peer]: "^1.0.0" }, ...more });
const NEW = pack("@me/new", { "@me/pad": "^2.0.0" });

const list = (...names: string[]) =>
  [
    ...names.map((name, index) => `import m${index} from "${name}/module";`),
    `export default { modules: [${names.map((_, index) => `m${index}()`).join(", ")}] };`,
  ].join("\n");

let registry: string;
let game: string;
/** What the tests with a real package manager leave: a folder, a registry. */
let leftovers: (() => Promise<void>)[] = [];

beforeEach(async () => {
  registry = await useRegistry({ modules: [] });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await releaseRegistry(registry);
  await fs.rm(game, { recursive: true, force: true });
  for (const clean of leftovers) await clean();
  leftovers = [];
});

const doctor = async () => {
  const { code, out, error } = await runGwen(game, "doctor");
  return { code, said: out + error };
};

/** Runs `gwen doctor` in a game that has these packages, and lists `own`. `inKit` is in the kit. */
async function check(config: string, packages: FixturePackage[], own = {}, inKit?: FixturePackage) {
  game = await writeModuleGame(config);
  const modules = path.join(game, "node_modules");
  for (const each of packages) await writePackage(path.join(modules, each.name), each);
  if (inKit) await writePackage(path.join(modules, "@me/kit/node_modules", inKit.name), inKit);
  const manifest = JSON.stringify({ type: "module", dependencies: own });
  await fs.writeFile(path.join(game, "package.json"), manifest);
  return doctor();
}

const ALL = { "@me/top": "1.0.0", "@me/kit": "1.0.0", "@me/pad": "1.0.0" };
const NO_PAD = { "@me/top": "1.0.0", "@me/kit": "1.0.0" };
const WITH_2 = { ...ALL, "@me/pad": "2.0.0" };

describe("gwen doctor, packages of the modules", { timeout: 60_000 }, () => {
  it("reports a missing plugin with its fix, when the config does not load", async () => {
    const { code, said } = await check(list("@me/kit"), [KIT], NO_PAD);

    expect(said).toContain("✗ gwen.config.ts parses: ");
    expect(said).toContain(
      `${FAILED}@me/pad is not installed, @me/kit asks for ^1.0.0${INSTALL_1}`,
    );
    expect(code).toBe(1);
  });

  it("reports a version out of range with its fix, once", async () => {
    const { code, said } = await check(list("@me/kit"), [KIT, PAD_2], WITH_2);

    expect(said).toContain(
      `${FAILED}@me/pad is in version 2.0.0, @me/kit asks for ^1.0.0${INSTALL_1}`,
    );
    expect(said).toContain(NOT_CHECKED);
    expect(code).toBe(1);
  });

  it.each([
    { spec: "^1.1.0", more: "" },
    { spec: "file:my-pad", more: '. The repair takes the place of "file:my-pad" in package.json' },
  ])("reports two copies with their fix, for a game with $spec", async ({ spec, more }) => {
    const own = { ...ALL, "@me/pad": spec };
    const newer = pack("@me/pad", {}, {}, "1.1.0");
    const { code, said } = await check(list("@me/kit"), [KIT, newer], own, PAD);

    expect(said).toContain(`${FAILED}@me/pad has two copies, 1.1.0 in ${game}`);
    expect(said).toContain(`@me/kit asks for ^1.0.0${more}${repair('pnpm add "@me/pad@1.0.0"')}`);
    expect(code).toBe(1);
  });

  it("reports a module of the config that is not installed", async () => {
    const { code, said } = await check(list("@me/kit"), []);

    expect(said).toContain(`${FAILED}@me/kit is not installed${repair("gwen add @me/kit")}`);
    expect(code).toBe(1);
  });

  it.each([
    { spec: "1.0.0", inKit: undefined },
    { spec: "file:pad", inKit: PAD },
  ])("asks for a plain install of a plugin listed as $spec", async ({ spec, inKit }) => {
    const { said } = await check(list("@me/kit"), [KIT], { ...ALL, "@me/pad": spec }, inKit);

    expect(said).toContain(
      `${FAILED}@me/pad is not installed, @me/kit asks for ^1.0.0${repair("pnpm install --no-frozen-lockfile")}`,
    );
  });

  it("reports, once, what the kit of a kit misses", async () => {
    const { said } = await check(list("@me/top", "@me/pad"), [TOP, KIT], NO_PAD);

    expect(said.split("@me/pad is not installed")).toHaveLength(2);
    expect(said).toContain(INSTALL_1);
  });

  const inDependencies = pack("@me/top", { "@me/kit": "" }, { peerDependencies: {} });
  it.each([
    { module: "a kit in the dependencies of another one", packages: [inDependencies, KIT] },
    { module: "a module that does not bring it", packages: [asking("@me/top", "@me/pad")] },
  ])("reports what $module asks for", async ({ packages }) => {
    const { said } = await check(list("@me/top"), [...packages, PAD_2], WITH_2);

    expect(said).toMatch(
      new RegExp(`${FAILED}@me/pad is in version 2.0.0, @me/(kit|top) asks for`),
    );
  });

  it("says who else asks for the plugin, when one command cannot please both", async () => {
    const own = { ...ALL, "@me/new": "1.0.0" };
    const { said } = await check(list("@me/kit", "@me/new"), [KIT, NEW, PAD], own);

    expect(said).toContain(
      `${FAILED}@me/pad is in version 1.0.0, @me/new asks for ^2.0.0. ` +
        "@me/kit asks for ^1.0.0: if no version goes with both, change the version of one of them",
    );
  });

  it("has nothing to check in a game with no module", async () => {
    const { code, said } = await check("export default {};", []);

    expect(said).toContain(`${PASSED}the game has no module to check`);
    expect(code).toBe(0);
  });

  it("reports a plugin that is there and not listed, when the build refuses the game", async () => {
    const { said } = await check(list("@me/kit"), [KIT, PAD], NO_PAD);

    expect(said).toContain(
      `${FAILED}@me/pad is not listed in package.json, @me/kit asks for ^1.0.0${repair('pnpm add "@me/pad@1.0.0"')}`,
    );
  });

  const optional = { peerDependenciesMeta: { "@me/pad": { optional: true } } };
  const once = code("@me/kit", "setup() { if (globalThis.ran) throw 1; globalThis.ran = true; }");
  const library = asking("@me/debug", "@me/pad", { exports: "./module.js" });
  it.each([
    // npm installs it with the module, and the build takes the game as it is.
    { game: "a package is there, not listed", packages: [asking("@me/kit", "@me/pad"), PAD] },
    { game: "the game chose the copy", packages: [KIT, PAD_2], own: { "@me/pad": "file:pad" } },
    { game: "a module asks for null", packages: [pack("@me/kit", {}, { peerDependencies: null })] },
    { game: "an optional package is absent", packages: [asking("@me/kit", "@me/pad", optional)] },
    {
      game: "a module of the game has the name of a library",
      packages: [library],
      config:
        code("@me/debug").replace("default", "const debug =") +
        "\nexport default { modules: [debug] };",
    },
    {
      game: "the file has another list",
      packages: [pack("@me/kit")],
      config: `import kit from "@me/kit/module";
export const other = { modules: ["some-tool"] };
const wrap = (modules) => ({ modules });
export default wrap([kit()]);`,
    },
    {
      game: "a setup works once only",
      packages: [{ ...pack("@me/kit"), files: { "module.js": once } }],
    },
  ])("passes when $game", async ({ packages, own = {}, config = list("@me/kit") }) => {
    const { code, said } = await check(config, packages, { "@me/kit": "1.0.0", ...own });

    expect(said).toMatch(new RegExp(`${PASSED}[12] module`));
    expect(code).toBe(0);
  });

  it("leaves to gwen a slot that the author can turn off", async () => {
    const world = optionalPackages.filter(({ name }) => name === "@me/world");
    const { code, said } = await check(list("@me/world"), world, { "@me/world": "1.0.0" });

    expect(said).toContain(`${PASSED}1 module(s) checked`);
    expect(said).toMatch(new RegExp(`✗ contract requirements satisfied: .*"${PLATFORMER}"`));
    expect(code).toBe(1);
  });

  it.each([
    { state: "not JSON", pad: { ...PAD, files: { "package.json": "{" } } },
    { state: "null", pad: { ...PAD, files: { "package.json": "null" } } },
    { state: "absent", pad: { ...PAD, name: "@me/pad/old" } },
  ])("answers when the package.json of a plugin is $state", async ({ pad }) => {
    const { said } = await check(list("@me/kit"), [KIT, pad], ALL);

    expect(said).toContain(`${FAILED}@me/pad is not installed, @me/kit asks for ^1.0.0`);
    expect(said).toContain("✓ WASM binary: ");
  });

  it("answers when the machine does not have the yarn of the game", async () => {
    await check(list("@me/kit"), [KIT], ALL);
    await fs.writeFile(path.join(game, "yarn.lock"), "");
    vi.stubEnv("PATH", game);

    expect((await doctor()).said).toContain(repair("yarn install"));
  });

  it.each(["export default {", list("./src/kit")])(
    "answers when the config is %j",
    async (config) => {
      const { said } = await check(config, []);

      expect(said).toContain(`${FAILED}not checked, gwen.config.ts is absent or does not load`);
    },
  );

  it("says that it checked nothing when a kit does not say what it brings", async () => {
    const lost = code("@me/kit", 'modules: () => { throw new Error("no"); }, setup() {}');
    const kit = { ...pack("@me/kit"), files: { "module.js": lost } };
    const { said } = await check(list("@me/kit"), [kit], { "@me/kit": "1.0.0" });

    expect(said).toContain(`${FAILED}not checked, the modules do not load`);
  });
});

const run = promisify(execFile);

/** Makes `game`, installs it with `manager`, and gives the folder of its caches. */
async function install(manager: string, packages: FixturePackage[], files: Record<string, string>) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-doctor-"));
  leftovers.push(() => fs.rm(work, { recursive: true, force: true }));
  await fs.mkdir(GENERATED, { recursive: true });
  game = await fs.mkdtemp(path.join(GENERATED, "doctor-"));
  const npm = await serveNpmPackage(work, ...packages);
  leftovers.push(() => npm.close());
  const caches = {
    npm_config_cache: "npm",
    npm_config_store_dir: "pnpm",
    npm_config_cache_dir: "pnpm-cache",
    YARN_CACHE_FOLDER: "yarn",
    BUN_INSTALL_CACHE_DIR: "bun",
  };
  for (const [name, folder] of Object.entries(caches)) vi.stubEnv(name, path.join(work, folder));
  vi.stubEnv("PATH", machinePath());
  // Without these, npm asks the public registry.
  vi.stubEnv("npm_config_audit", "false");
  vi.stubEnv("npm_config_update_notifier", "false");
  const workspace = "packages: ['packages/*']\nautoInstallPeers: false\n";
  const all = {
    ".npmrc": `@me:registry=${npm.url}\n`,
    ...(manager === "pnpm" ? { "pnpm-workspace.yaml": workspace } : {}),
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    await fs.mkdir(path.dirname(path.join(game, name)), { recursive: true });
    await fs.writeFile(path.join(game, name), text);
  }
  // The game of an author who made npm accept it.
  const env = { ...process.env, npm_config_legacy_peer_deps: "true" };
  await run(manager, ["install"], { cwd: game, env });
  await assertNoLinkOut(game);
}

const commandsOf = (said: string) =>
  [...said.matchAll(/^ {6}(\S.*)$/gm)].map(([, command]) => command);

describe("the commands of gwen doctor", { timeout: 90_000 }, () => {
  const MANAGERS = ["npm", "pnpm", "yarn", "bun"];

  it.each(MANAGERS)("repair the game with %s", async (manager) => {
    if (isAbsent(manager)) return;
    const own = { dependencies: { "@me/two": "1.0.0" } };
    const packages = [
      ...[PAD, PAD_2, KIT, pack("@me/two"), pack("@me/two", {}, {}, "1.1.0")],
      ...[pack("@me/twin", { "@me/two": "^1.0.0" }, own), pack("@me/gone")],
      ...[pack("@me/late", { "@me/miss": "^1.0.0", "@me/lost": "^1.0.0" })],
      ...[pack("@me/miss"), pack("@me/lost")],
    ];
    const modules = { "@me/kit": "1.0.0", "@me/late": "1.0.0", "@me/twin": "1.0.0" };
    // Out of range, in two copies, listed and then gone. The late kit misses one that is not listed.
    const plugins = { "@me/pad": "2.0.0", "@me/two": "1.1.0", "@me/lost": "1.0.0" };
    const dependencies = { ...modules, ...plugins };
    await install(manager, packages, {
      "package.json": JSON.stringify({ type: "module", private: true, dependencies }),
      "gwen.config.ts": list(...Object.keys(modules), "@me/gone"),
    });
    await fs.rm(path.join(game, "node_modules/@me/miss"), { recursive: true, force: true });
    await fs.rm(path.join(game, "node_modules/@me/lost"), { recursive: true });

    const before = await doctor();
    const commands = commandsOf(before.said);
    expect(before.code).toBe(1);
    expect(commands).toHaveLength(3);
    // The two others give the copy of the game to the kit.
    if (manager === "npm" || manager === "bun") expect(before.said).toContain("two copies");

    for (const command of commands) {
      const added = /^gwen add (.+)$/.exec(command)?.[1];
      if (added === undefined) await run("sh", ["-c", command], { cwd: game });
      else await runGwen(game, "add", added, "--yes");
    }
    const after = await doctor();
    expect(after.said).toContain(`${PASSED}8 module(s) checked`);
    expect(after.code).toBe(0);
  });

  const inBoth = MANAGERS.flatMap((manager) => [
    { manager, by: "the workspace", own: false },
    { manager, by: "the workspace and the game", own: true },
  ]);
  it.each(inBoth)("repair, with $manager, a plugin listed by $by", async ({ manager, own }) => {
    if (isAbsent(manager)) return;
    const files = (pad: string) => ({
      "package.json": JSON.stringify({
        ...{ name: "root", private: true, workspaces: ["packages/*"] },
        dependencies: { "@me/kit": "1.0.0", "@me/pad": pad },
      }),
      "packages/game/package.json": JSON.stringify({
        ...{ name: "game", version: "1.0.0", type: "module" },
        dependencies: own ? { "@me/pad": pad } : {},
      }),
    });
    const config = { "packages/game/gwen.config.ts": list("@me/kit") };
    await install(manager, [PAD, PAD_2, KIT], { ...files("2.0.0"), ...config });
    const root = await fs.realpath(game);
    const cwd = path.join(root, "packages/game");
    const before = await runGwen(cwd, "doctor");
    const named = [...(own ? [`${cwd}/package.json`] : []), `${root}/package.json`];
    expect(before.error).toContain(
      `@me/kit asks for ^1.0.0. Write version "^1.0.0" of @me/pad in ${named.join(" and in ")} first\n`,
    );

    for (const [name, text] of Object.entries(files("^1.0.0"))) {
      await fs.writeFile(path.join(root, name), text);
    }
    const commands = commandsOf(before.error);
    expect(commands).toEqual([expect.not.stringContaining("@me/pad")]);
    await run("sh", ["-c", commands[0]], { cwd });
    const after = await runGwen(cwd, "doctor");
    expect(after.out).toContain(`${PASSED}2 module(s) checked`);
    expect(after.code).toBe(0);

    for (const folder of [root, cwd]) {
      await fs.rm(path.join(folder, "node_modules/@me/pad"), { recursive: true, force: true });
    }
    const gone = await runGwen(cwd, "doctor");
    expect(gone.error).toContain("@me/pad is not installed, @me/kit asks for ^1.0.0\n");
  });
});
