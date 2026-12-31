/** A question that the author closes with a key, in a real terminal: the command stops there. */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, it } from "vitest";
import { linkModules } from "../link-modules.js";
import { writePackage } from "../npm-registry.js";
import { module, OPTIONAL, PAD, PAD_2, WITH_PAD, WITH_SLOT } from "../peers-game.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";
import { CTRL_C, CTRL_D, ESCAPE, runInTerminal, type Typed } from "../terminal.js";

const BIN = fileURLToPath(new URL("../../bin.js", import.meta.url));
/** It says that it ran, then does what the test wrote in `npm-does`: nothing without it. */
const NPM = '#!/bin/sh\necho "$@" >> npm-ran\n[ ! -f npm-does ] || . ./npm-does\n';
/** The code of a config can leave a timer, which keeps the command alive. */
const CONFIG = "setInterval(() => {}, 1000);\nexport default { modules: [] };\n";
const KEYS = [
  { key: "Ctrl+C", keys: CTRL_C },
  { key: "Ctrl+D", keys: CTRL_D },
  { key: "Escape", keys: ESCAPE },
];
let work: string;
let registry: string;

beforeAll(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-question-"));
  registry = await useRegistry({
    modules: [
      entry("pad", { provides: ["input"] }),
      entry("hero", { requires: { services: ["input"] } }),
    ],
  });
  await fs.mkdir(path.join(work, "bin"));
  await fs.writeFile(path.join(work, "bin/npm"), NPM, { mode: 0o755 });
});

afterAll(async () => {
  await releaseRegistry(registry);
  await fs.rm(work, { recursive: true, force: true });
});

/** A folder for one test: these run at the same time. */
const folder = () => fs.mkdtemp(path.join(work, "game-"));
const files = async (game: string) =>
  (await fs.readdir(game)).filter((name) => name !== "node_modules").sort();

/** Runs `gwen` with the npm of this test, and gives how it ends. */
async function gwen(game: string, args: string[], ...typed: Typed[]) {
  const path_ = `PATH=${path.join(work, "bin")}:${process.env["PATH"]}`;
  const command = ["/usr/bin/env", path_, process.execPath, BIN, ...args];
  const { code, said, left } = await runInTerminal(game, command, ...typed);
  return { code, left, hasStack: /\n\s+at .+:\d+/.test(said), said };
}

/** The end of a command whose last question was closed. */
const CLOSED = { code: 130, left: 0, hasStack: false };

describe.concurrent("gwen init", { timeout: 20_000 }, () => {
  const NAME = "Project name:";
  const MODULES = "Select optional modules:";

  it.for(KEYS)(
    "$key at the name ends with 130 and writes no file",
    async ({ keys }, { expect }) => {
      const game = await folder();
      const end = await gwen(game, ["init"], { at: NAME, keys });

      expect(end).toMatchObject(CLOSED);
      expect(end.said).not.toContain(MODULES);
      expect(await files(game)).toEqual([]);
    },
  );

  it.for(KEYS)(
    "$key at the modules ends with 130 and writes no file",
    async ({ keys }, { expect }) => {
      const game = await folder();
      const end = await gwen(game, ["init"], { at: NAME, keys: "mine\r" }, { at: MODULES, keys });

      expect(end).toMatchObject(CLOSED);
      expect(await files(game)).toEqual([]);
    },
  );

  it("Ctrl+D after a choice ends with 130 too", async ({ expect }) => {
    const game = await folder();
    const end = await gwen(game, ["init", "mine"], { at: MODULES, keys: ` ${CTRL_D}` });

    expect(end).toMatchObject(CLOSED);
    expect(await files(game)).toEqual([]);
  });

  it("an answer to each question makes the game", async ({ expect }) => {
    const game = await folder();
    const end = await gwen(
      game,
      ["init"],
      { at: NAME, keys: "mine\r" },
      { at: MODULES, keys: " \r" },
    );

    expect(end).toMatchObject({ code: 0, left: 0 });
    const manifest = await fs.readFile(path.join(game, "mine/package.json"), "utf8");
    expect(manifest).toContain("@fixture/pad");
  });
});

/** A game that has these packages, and lists them. */
async function start(...packages: (typeof PAD)[]) {
  const game = await folder();
  await linkModules(game);
  for (const each of packages) await writePackage(path.join(game, "node_modules", each.name), each);
  const dependencies = Object.fromEntries(packages.map(({ name, version }) => [name, version]));
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  const manifest = JSON.stringify({ type: "module", dependencies });
  await fs.writeFile(path.join(game, "package.json"), manifest);
  return game;
}

const WITH_OPTIONAL = { ...WITH_SLOT, manifest: { ...WITH_SLOT.manifest, ...OPTIONAL } };
const HERO = module("@fixture/hero", "1.0.0");
const UNCHANGED = "The config is unchanged.";
const STATE = `Installed: @me/kit. ${UNCHANGED}`;
const QUESTIONS = [
  { what: "the provider", kit: HERO, others: [], at: "Install it?", state: UNCHANGED },
  { what: "a version to change", kit: WITH_PAD, others: [PAD_2], at: "Change it?", state: STATE },
  {
    what: "the optional packages",
    kit: WITH_OPTIONAL,
    others: [],
    at: "Which optional packages",
    state: STATE,
  },
];

describe.concurrent.each(QUESTIONS)(
  "gwen add at the question of $what",
  { timeout: 20_000 },
  ({ kit, others, at, state }) => {
    it.for(KEYS)(
      "$key ends with 130, installs nothing and keeps the config",
      async ({ keys }, { expect }) => {
        const game = await start(kit, ...others);

        const end = await gwen(game, ["add", kit.name], { at, keys });

        expect(end).toMatchObject(CLOSED);
        expect(end.said).toContain(state);
        expect(await files(game)).toEqual(["gwen.config.ts", "package.json"]); // And no `npm-ran`.
        expect(await fs.readFile(path.join(game, "gwen.config.ts"), "utf8")).toBe(CONFIG);
      },
    );
  },
);

/** `npm` changes the plugin of the game to 1.0.0, then refuses the provider for `@me/other` 2.0.0. */
const NPM_DOES = `case "$*" in
  "install @fixture/hero@"*) cp -R next/. node_modules/@fixture/hero; cp next.json package.json ;;
  install*) exit 1 ;;
  "view @fixture/pad "*) echo '{"version":"1.0.0","peerDependencies":{"@me/other":"^1.0.0"}}' ;;
  "view @me/other@^1.0.0 "*) echo '"1.0.0"' ;;
  "view @me/other@"*) echo '"2.0.0"' ;;
  *) echo '{}' ;;
esac
`;
const KIT = module("@me/kit", "1.0.0", { [HERO.name]: "^1.0.0" }, HERO.name);
const CHANGE = { at: "Change it?", keys: "y" };
const LATER = [
  { what: "the provider", before: [CHANGE], at: "Install it?" },
  {
    what: "a version that the provider changes",
    before: [CHANGE, { at: "Install it?", keys: "y" }],
    at: "Change it?",
  },
];

describe.concurrent.each(LATER)(
  "gwen add at the question of $what, after an install",
  { timeout: 20_000 },
  ({ before, at }) => {
    it.for(KEYS)("$key ends with 130 and says what is installed", async ({ keys }, { expect }) => {
      const game = await start({ ...HERO, version: "2.0.0" }, KIT, module("@me/other", "2.0.0"));
      const manifest = await fs.readFile(path.join(game, "package.json"), "utf8");
      const config = `import hero from "@fixture/hero/module";
import kit from "@me/kit/module";
export default { modules: [hero(), kit()] };\n`;
      await fs.writeFile(path.join(game, "gwen.config.ts"), config);
      await writePackage(path.join(game, "next"), HERO);
      const next = manifest.replace('hero":"2.0.0"', 'hero":"^1.0.0"');
      await fs.writeFile(path.join(game, "next.json"), next);
      await fs.writeFile(path.join(game, "npm-does"), NPM_DOES);

      const end = await gwen(game, ["add", HERO.name], ...before, { at, keys });

      expect(end).toMatchObject(CLOSED);
      const last = end.said.slice(end.said.lastIndexOf(at));
      expect(last).toContain(`Installed: ${HERO.name}. ${UNCHANGED}`);
      expect(end.said).not.toContain("Nothing is installed");
      expect(await fs.readFile(path.join(game, "gwen.config.ts"), "utf8")).toBe(config);
    });
  },
);

it("gwen add still installs what the author accepts", { timeout: 20_000 }, async ({ expect }) => {
  const game = await start(HERO);

  const end = await gwen(game, ["add", HERO.name], { at: "Install it?", keys: "y" });

  expect(end.left).toBe(0);
  expect(await fs.readFile(path.join(game, "npm-ran"), "utf8")).toContain("@fixture/pad");
});

describe.concurrent("gwen scaffold package", { timeout: 20_000 }, () => {
  const TYPE = "Package type";

  it.for(KEYS.slice(0, 2))("$key after a text ends with 130", async ({ keys }, { expect }) => {
    const game = await folder();
    const end = await gwen(game, ["scaffold", "package"], { at: "Package name", keys: `a${keys}` });

    expect(end).toMatchObject(CLOSED);
    expect(await files(game)).toEqual([]);
  });

  it.for(KEYS.slice(0, 2))("$key at a list ends with 130", async ({ keys }, { expect }) => {
    const game = await folder();
    const end = await gwen(game, ["scaffold", "package", "mine"], { at: TYPE, keys });

    expect(end).toMatchObject(CLOSED);
    expect(end.said.endsWith("\u001b[?25h")).toBe(true); // The cursor is there again.
    expect(await files(game)).toEqual([]);
  });
});
