/** The kits that a game has to install too, when only a folder above it does. */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isReady, withKits } from "../../src/core/apart-game.js";
import { writePackage } from "../npm-registry.js";
import { isAbsent, machinePath } from "../package-managers.js";

let top: string;
let game: string;

beforeEach(async () => {
  top = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gwen-apart-")));
  game = path.join(top, "games/one");
  await fs.mkdir(game, { recursive: true });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(top, { recursive: true, force: true });
});

const pack = (name: string, version: string, peerDependencies = {}) => ({
  name,
  version,
  manifest: { type: "module", exports: { "./module": "./module.js" }, peerDependencies },
  files: { "module.js": "export default {};\n" },
});
const KIT = pack("@me/kit", "1.2.0", { "@me/pad": "^1.0.0" });
const PAD = pack("@me/pad", "1.0.0");
const OPTIONAL = { peerDependenciesMeta: { "@me/pad": { optional: true } } };
const NPM = { lock: "games/one/package-lock.json" };
const PNPM = "games/one/pnpm-lock.yaml";

const WORKSPACES = { workspaces: ["games/*"] };

/** Writes a game with its lock file, and packages by their folder in `top`. */
async function start({ own = {}, root = WORKSPACES, lock = PNPM, packages = ABOVE }: Start) {
  await fs.writeFile(path.join(top, "package.json"), JSON.stringify(root));
  await fs.writeFile(path.join(top, "pnpm-workspace.yaml"), 'packages: ["games/*"]\n');
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(own));
  await fs.writeFile(path.join(top, lock), "");
  for (const [folder, each] of Object.entries(packages)) {
    await writePackage(path.join(top, folder), each);
  }
}

interface Start {
  own?: object;
  root?: object;
  lock?: string;
  packages?: Record<string, typeof KIT>;
}

const ABOVE: Record<string, typeof KIT> = { "node_modules/@me/kit": KIT };

/** What comes with an install of `names` in the game. */
const added = (names = ["@me/pad@^1.0.0"], modules = ["@me/kit"]) =>
  withKits({ names, peers: new Map(), listed: [] }, game, modules);

/** What comes when the game does not load. */
const repaired = (blind = ["@me/kit"], modules = blind) =>
  withKits({ names: [], peers: new Map(), listed: [], blind }, game, modules);

describe("withKits", () => {
  it("adds the kit of a folder above, in the version that is there", async () => {
    await start({});

    const { names, notes } = await added();

    expect(names).toEqual(["@me/pad@^1.0.0", "@me/kit@1.2.0"]);
    expect(notes).toEqual([
      `@me/kit is only in ${top}/node_modules/@me/kit, and does not see @me/pad in the game, ` +
        "which has its own lock file: the game has to list it too",
    ]);
  });

  it("adds the kit that brings it too, and nothing that these kits have", async () => {
    await start({
      packages: {
        "node_modules/@me/kit": pack("@me/kit", "1.2.0", { "@me/pad": "1", "@me/other": "1" }),
        "node_modules/@me/big": pack("@me/big", "3.0.0", { "@me/kit": "1" }),
        "node_modules/@me/other": pack("@me/other", "1.0.0"),
      },
    });

    const { names } = await added(undefined, ["@me/big"]);

    expect(names).toEqual(["@me/pad@^1.0.0", "@me/kit@1.2.0", "@me/big@3.0.0"]);
  });

  it("does not add a kit twice", async () => {
    await start({});

    expect((await added(["@me/pad", "@me/kit@^1.0.0"])).names).toEqual([
      "@me/pad",
      "@me/kit@^1.0.0",
    ]);
  });

  it.each([
    { spec: "file:./vendor/kit.tgz", isAdded: false },
    { spec: "github:me/kit", isAdded: false },
    { spec: "npm:@you/kit@1", isAdded: false },
    { spec: "catalog:", isAdded: true },
    { spec: "^1.0.0", isAdded: true },
  ])("the folder above lists the kit as $spec: adds it, $isAdded", async ({ spec, isAdded }) => {
    await start({ root: { ...WORKSPACES, dependencies: { "@me/kit": spec } } });

    const { names, notes } = await added();

    expect(names).toEqual(["@me/pad@^1.0.0", ...(isAdded ? ["@me/kit@1.2.0"] : [])]);
    const how = `Write it in ${game}/package.json, with its path or its address`;
    expect(notes.map((note) => note.includes(how))).toEqual([!isAdded]);
  });

  it("the author writes the kit: says where to write it, and does not ask a registry", async () => {
    await start({ packages: { "packages/kit": KIT } });
    await fs.mkdir(path.join(top, "node_modules/@me"), { recursive: true });
    await fs.symlink(path.join(top, "packages/kit"), path.join(top, "node_modules/@me/kit"));

    const { names, notes } = await added();

    expect(names).toEqual(["@me/pad@^1.0.0"]);
    expect(notes).toEqual([expect.stringContaining(`Write it in ${game}/package.json`)]);
  });

  it("npm does not read a workspace of pnpm: adds the kit", async () => {
    await start({ root: {}, lock: "games/one/package-lock.json" });

    expect((await added()).names).toEqual(["@me/pad@^1.0.0", "@me/kit@1.2.0"]);
  });

  it.each([
    { patterns: ["apps/*"] },
    { patterns: ["games"] },
    { patterns: ["games/*", "!games/one"] },
    { patterns: [] },
  ])("npm installs alone a game that $patterns leave out: adds the kit", async ({ patterns }) => {
    await start({ root: { workspaces: patterns }, ...NPM });

    expect((await added()).names).toEqual(["@me/pad@^1.0.0", "@me/kit@1.2.0"]);
  });

  it("the game has the plugin already: adds the kit that does not see it", async () => {
    await start({ packages: { ...ABOVE, "games/one/node_modules/@me/pad": PAD } });

    const { names, notes } = await repaired();

    expect(names).toEqual(["@me/kit@1.2.0"]);
    expect(notes).toEqual([expect.stringContaining("does not see @me/pad in the game")]);
    expect(await isReady("@me/kit", game)).toBe(false);
  });

  it("the kit can do without the plugin that the game has: adds the kit too", async () => {
    const kit = { ...KIT, manifest: { ...KIT.manifest, ...OPTIONAL } };
    await start({
      packages: { "node_modules/@me/kit": kit, "games/one/node_modules/@me/pad": PAD },
    });

    expect((await repaired()).names).toEqual(["@me/kit@1.2.0"]);
  });

  it("the game does not have the plugin: the kit is not what it misses", async () => {
    await start({});

    expect(await repaired()).toEqual({ names: [], notes: [] });
    expect(await isReady("@me/kit", game)).toBe(true);
  });

  it("the plugin is above too: the kit is fine there", async () => {
    await start({ packages: { ...ABOVE, "node_modules/@me/pad": PAD } });

    expect(await repaired()).toEqual({ names: [], notes: [] });
    expect(await isReady("@me/kit", game)).toBe(true);
  });

  it("the kit of a kit does not see the plugin: comes with that kit, and with no other", async () => {
    await start({
      packages: {
        ...ABOVE,
        "node_modules/@me/big": pack("@me/big", "3.0.0", { "@me/kit": "1" }),
        "games/one/node_modules/@me/pad": PAD,
      },
    });

    expect(await isReady("@me/big", game)).toBe(false);
    expect((await added(["@me/big"], ["@me/big"])).names).toEqual(["@me/big", "@me/kit@1.2.0"]);
    expect(await added(["@me/other"], ["@me/big"])).toEqual({ names: ["@me/other"], notes: [] });
  });

  it.each([
    { spec: "^1.0.0", name: "@me/pad@^1.0.0" },
    { spec: "catalog:", name: "@me/pad" },
    { spec: "file:./vendor/pad.tgz", name: undefined },
  ])("only the root lists the plugin, as $spec: names it for the game", async ({ spec, name }) => {
    await start({ root: { ...WORKSPACES, dependencies: { "@me/pad": spec } }, packages: {} });
    const listed = { names: [], peers: new Map(), listed: ["@me/pad"] };

    const { names, notes } = await withKits(listed, game, []);

    expect(names).toEqual(name === undefined ? [] : [name]);
    const how = `Write it in ${game}/package.json, with its path or its address`;
    expect(notes.map((note) => note.includes(how))).toEqual(name === undefined ? [true] : []);
  });

  it.each([
    { by: "the game", own: { dependencies: { "@me/pad": "^1.0.0" } }, lock: PNPM },
    { by: "the root that installs it", own: {}, lock: "pnpm-lock.yaml" },
  ])("the plugin is listed by $by: a plain install gives it", async ({ own, lock }) => {
    const dependencies = { "@me/pad": "^1.0.0" };
    await start({ own, lock, root: { ...WORKSPACES, dependencies }, packages: {} });
    const listed = { names: [], peers: new Map(), listed: ["@me/pad"] };

    expect(await withKits(listed, game, [])).toEqual({ names: [], notes: [] });
  });

  it.each([
    { lock: PNPM, isSaid: false },
    { lock: "games/one/package-lock.json", isSaid: true },
  ])("a kit by a path, $lock: says that npm links a folder, $isSaid", async ({ lock, isSaid }) => {
    await start({ root: { dependencies: { "@me/kit": "file:./kit" } }, lock });

    const { notes } = await added();

    expect(notes.map((note) => note.includes("npm links a folder"))).toEqual([isSaid]);
  });

  const inGame: Start = { packages: { "games/one/node_modules/@me/kit": KIT } };
  const cases: (Start & { what: string; names?: string[] })[] = [
    { what: "the game lists the kit", own: { dependencies: { "@me/kit": "1.2.0" } } },
    { what: "the kit asks for none of these", names: ["@me/other"] },
    { what: "npm installs in the root", lock: "games/one/package-lock.json" },
    { what: "bun installs in the root", lock: "games/one/bun.lock" },
    { what: "the lock file is above", lock: "pnpm-lock.yaml" },
    { what: "the kit is in the game", ...inGame },
    {
      what: "npm, a workspace of yarn 1",
      root: { workspaces: { packages: ["games/**"] } },
      ...NPM,
    },
    { what: "npm, a pattern with ./ and /", root: { workspaces: ["./games/*/"] }, ...NPM },
  ];
  it.each(cases)("$what: adds nothing", async ({ names, ...files }) => {
    await start(files);

    expect(await added(names)).toEqual({ names: names ?? ["@me/pad@^1.0.0"], notes: [] });
  });

  it.skipIf(isAbsent("yarn"))("yarn 1 installs in the root: adds nothing", async () => {
    vi.stubEnv("PATH", machinePath());
    await start({ lock: "games/one/yarn.lock" });

    expect(await added()).toEqual({ names: ["@me/pad@^1.0.0"], notes: [] });
  });
});
