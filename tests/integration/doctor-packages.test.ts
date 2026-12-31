/**
 * The `packages of the modules` check of `gwen doctor`: the real command, in games with packages
 * that do not go together. `doctor-repair.test.ts` runs the commands that it gives.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeModuleGame } from "../module-game.js";
import { code, KIT, list, pack, PAD, PAD_2, PASSED } from "../module-packages.js";
import { writePackage, type FixturePackage } from "../npm-registry.js";
import { KIT as PLATFORMER, optionalPackages } from "../optional-kits.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const FAILED = "✗ packages of the modules: ";
const NOT_CHECKED = "✗ contract requirements satisfied: not checked, the packages above come first";
/** The game of these tests is in the workspace of the cli, which has a lock file of pnpm. */
const repair = (...commands: string[]) =>
  ["\n    To repair, run:", ...commands].join("\n      ") + "\n";
const INSTALL_1 = repair('pnpm add "@me/pad@^1.0.0"');

const TOP = pack("@me/top", { "@me/kit": "^1.0.0" });
/** A package that asks for another one, and does not bring it. */
const asking = (name: string, peer: string, more = {}) =>
  pack(name, {}, { peerDependencies: { [peer]: "^1.0.0" }, ...more });
const NEW = pack("@me/new", { "@me/pad": "^2.0.0" });

let registry: string;
let game: string;

beforeEach(async () => {
  registry = await useRegistry({ modules: [] });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await releaseRegistry(registry);
  await fs.rm(game, { recursive: true, force: true });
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

  const FILE = { "@me/pad": "file:pad" };
  const INSTALL = "pnpm install --no-frozen-lockfile";
  it.each([
    { game: "is in no other field: pnpm installs it", own: {}, command: INSTALL },
    { game: "is in dependencies too", own: { dependencies: FILE }, command: INSTALL },
    { game: "is in devDependencies too", own: { devDependencies: FILE }, command: INSTALL },
    {
      game: "is in optionalDependencies too",
      own: { optionalDependencies: FILE },
      command: INSTALL,
    },
    {
      game: "is out of range in dependencies",
      own: { dependencies: { "@me/pad": "2.0.0" } },
      plugin: PAD_2,
      command: 'pnpm add "@me/pad@^1.0.0"',
    },
  ])("adds no dev dependency for a peer that $game", async ({ own, plugin, command }) => {
    await check(list("@me/kit"), plugin ? [KIT, plugin] : [KIT]);
    const manifest = { type: "module", peerDependencies: { "@me/pad": "^1.0.0" }, ...own };
    // By default pnpm installs a peer, and the other fields do not matter.
    if (Object.keys(own).length > 0) vi.stubEnv("npm_config_auto_install_peers", "false");
    await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));

    expect((await doctor()).said).toContain(`@me/kit asks for ^1.0.0${repair(command)}`);
  });

  const TEXT_FIELD = '{ "peerDependencies": { "@me/pad": "1.0.0" }, "dependencies": "x" }';
  it.each(["{", "null", '{ "peerDependencies": "x" }', TEXT_FIELD])(
    "answers when the package.json of the game is %j",
    async (manifest) => {
      await check(list("@me/kit"), [KIT]);
      await fs.writeFile(path.join(game, "package.json"), manifest);

      expect((await doctor()).said).toContain(
        "@me/pad is not installed, @me/kit asks for ^1.0.0\n",
      );
    },
  );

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

  const slots = optionalPackages.filter(({ version }) => version === "1.0.0");
  const inPlatformer = (at: string) => `a slot of ${PLATFORMER} for ${at}`;
  it.each([
    {
      who: "the game",
      config: list(PLATFORMER).replace("m0()", "m0({ modules: { camera: false, sound: false } })"),
      off: [
        `the game turned off ${inPlatformer("@me/camera, at modules.0.modules.camera")}`,
        `the game turned off ${inPlatformer("@me/sound, at modules.0.modules.sound")}`,
      ],
    },
    {
      who: "a kit",
      config: list("@me/calm"),
      off: [
        `@me/calm turned off ${inPlatformer("@me/camera, at modules.0.modules.my-kit.modules.camera")}`,
      ],
    },
    { who: "nobody", config: list(PLATFORMER), off: [] },
  ])("says which optional slots $who turned off", async ({ config, off }) => {
    const own = Object.fromEntries(slots.map(({ name, version }) => [name, version]));
    const { code, said } = await check(config, slots, own);

    const [, told] = said.split(PASSED);
    expect(told?.split("\n[")[0]?.split("\n    ")).toEqual([
      expect.stringMatching(/^\d module\(s\) checked$/),
      ...off,
    ]);
    expect(code).toBe(0);
  });

  it("says which slots are off when another one misses its package", async () => {
    const config = list(PLATFORMER).replace("m0()", "m0({ modules: { camera: false } })");
    const packages = slots.filter(({ name }) => name === PLATFORMER || name === "@me/pad");
    const { said } = await check(config, packages, { [PLATFORMER]: "1.0.0", "@me/pad": "1.0.0" });

    expect(said).toContain(
      `module(s) checked\n    the game turned off a slot of ${PLATFORMER} for`,
    );
    expect(said).toContain("✗ contract requirements satisfied: ");
  });

  it("answers when a module refuses its options, and a slot misses its package", async () => {
    const refuses = 'validate() { throw new Error("no level"); }, setup() {}';
    const strict = { ...pack("@me/strict"), files: { "module.js": code("@me/strict", refuses) } };
    const packages = slots.filter(({ name }) => name === PLATFORMER || name === "@me/pad");
    const own = { [PLATFORMER]: "1.0.0", "@me/pad": "1.0.0", "@me/strict": "1.0.0" };
    const { code: exit, said } = await check(
      list(PLATFORMER, "@me/strict"),
      [...packages, strict],
      own,
    );

    expect(said).toContain("✓ WASM binary: ");
    const [, contract] = said.split("✗ contract requirements satisfied: ");
    expect(contract).toContain('"@me/camera"');
    expect(contract).toContain("\n    no level\n");
    expect(exit).toBe(1);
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
