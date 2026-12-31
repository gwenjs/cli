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
/**
 * It says that it ran. With a folder `next`, it installs the packages from there, and lists them. As the
 * real one, it refuses `@fixture/pad` 1.0.0 beside `@me/other` 2.0.0.
 */
const NPM = `#!/usr/bin/env node
const fs = require("node:fs");
const [command, ...args] = process.argv.slice(2);
fs.appendFileSync("npm-ran", [command, ...args].join(" ") + "\\n");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const split = (spec) => [spec.replace(/(?<!^)@.*$/, ""), /(?<!^)@(.*)$/.exec(spec)?.[1]];
if (command === "view") {
  const [name, range = "^1.0.0"] = split(args[0]);
  const version = range.startsWith("^") ? "1.0.0" : range;
  console.log(JSON.stringify(args[1] === "version" && args[2] !== "peerDependencies"
    ? version : { version, ...read("next/" + name + "/package.json") }));
} else if (command !== "install") console.log("{}");
else if (fs.existsSync("next")) {
  const manifest = read("package.json");
  const given = args.filter((arg) => !arg.startsWith("-")).map(split);
  const absent = Object.entries(manifest.dependencies ?? {}).filter(([name]) => !fs.existsSync("node_modules/" + name));
  const specs = given.length > 0 ? given : absent;
  const names = specs.map(([name]) => name);
  const other = "node_modules/@me/other/package.json";
  const isOld = fs.existsSync(other) && read(other).version === "2.0.0";
  if (isOld && names.includes("@fixture/pad") && !names.includes("@me/other")) process.exit(1);
  const field = args.includes("--save-dev") ? "devDependencies" : "dependencies";
  for (const [name, range = "^1.0.0"] of specs) {
    fs.cpSync("next/" + name, "node_modules/" + name, { recursive: true });
    manifest[field] = { ...manifest[field], [name]: range };
  }
  fs.writeFileSync("package.json", JSON.stringify(manifest));
}
`;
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
  {
    what: "the provider",
    kit: HERO,
    others: [],
    at: "Install it?",
    state: `Installed: ${HERO.name}. ${UNCHANGED}`,
  },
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

const OTHER = module("@me/other", "1.0.0");
const OTHER_2 = module("@me/other", "2.0.0");
const PROVIDER = module("@fixture/pad", "1.0.0", { [OTHER.name]: "^1.0.0" });
const WITH_HERO = module("@me/kit", "1.0.0", { [HERO.name]: "^1.0.0" }, HERO.name);
/** `kit` with an optional slot for `@me/pad`, that asks for `peers` too. */
const withSlot = ({ name }: { name: string }, peers = {}) => ({
  ...WITH_SLOT,
  name,
  files: { "module.js": WITH_SLOT.files["module.js"].replace(WITH_SLOT.name, name) },
  manifest: {
    ...WITH_SLOT.manifest,
    ...OPTIONAL,
    peerDependencies: { ...WITH_SLOT.manifest.peerDependencies, ...peers },
  },
});
const HERO_WITH_SLOT = withSlot(HERO);
const ASKING = withSlot(WITH_HERO, { [OTHER.name]: "^1.0.0" });
const config = (...names: string[]) =>
  `${names.map((name, index) => `import m${index} from "${name}/module";\n`).join("")}
export default { modules: [${names.map((_, index) => `m${index}()`).join(", ")}] };\n`;

const INSTALL = { at: "Install it?", keys: "y" };
const CHANGE = { at: "Change it?", keys: "y" };
const SLOTS = "Which optional packages";
const NOTHING = `The command installed nothing. ${UNCHANGED}`;
/** `there`: what the game has. `next`: what npm can install. `said`: what is there at the end. */
const LATER = [
  {
    what: "a version, before any install",
    there: [{ ...HERO, version: "2.0.0" }, WITH_HERO],
    next: [],
    listed: config(HERO.name, WITH_HERO.name),
    add: HERO.name,
    before: [],
    at: CHANGE.at,
    said: [],
  },
  {
    what: "the provider, after the module",
    there: [{ ...HERO, version: "2.0.0" }, WITH_HERO],
    next: [HERO],
    listed: config(HERO.name, WITH_HERO.name),
    add: HERO.name,
    before: [CHANGE],
    at: INSTALL.at,
    said: [HERO.name],
  },
  {
    what: "a version, after the module",
    there: [{ ...HERO, version: "2.0.0" }, WITH_HERO, OTHER_2],
    next: [HERO, PROVIDER],
    listed: config(HERO.name, WITH_HERO.name),
    add: HERO.name,
    before: [CHANGE, INSTALL],
    at: CHANGE.at,
    said: [HERO.name],
  },
  {
    what: "the slots, after a needed package",
    there: [ASKING],
    next: [OTHER],
    listed: config(ASKING.name),
    add: ASKING.name,
    before: [],
    at: SLOTS,
    said: [ASKING.name, OTHER.name],
  },
  {
    what: "the slots, after a needed peer",
    there: [ASKING],
    next: [OTHER],
    listed: config(ASKING.name),
    add: ASKING.name,
    before: [],
    at: SLOTS,
    said: [ASKING.name, OTHER.name],
    more: {
      peerDependencies: { [OTHER.name]: "^1.0.0" },
      peerDependenciesMeta: { [OTHER.name]: { optional: true } },
    },
  },
  {
    what: "the slots, after a plain install",
    there: [ASKING],
    next: [OTHER],
    listed: config(ASKING.name),
    add: ASKING.name,
    before: [],
    at: SLOTS,
    said: [ASKING.name, OTHER.name],
    more: { dependencies: { [ASKING.name]: ASKING.version, [OTHER.name]: "^1.0.0" } },
  },
  {
    what: "the slots, after a version",
    there: [HERO_WITH_SLOT, OTHER_2],
    next: [PROVIDER, OTHER],
    listed: CONFIG,
    add: HERO.name,
    before: [INSTALL, CHANGE],
    at: SLOTS,
    said: [HERO.name, PROVIDER.name, OTHER.name],
  },
  {
    what: "a version, after one run of npm",
    there: [OTHER_2],
    next: [HERO, PROVIDER],
    listed: CONFIG,
    add: HERO.name,
    before: [INSTALL],
    at: CHANGE.at,
    said: [HERO.name],
    more: {
      peerDependencies: { [PROVIDER.name]: "^1.0.0" },
      peerDependenciesMeta: { [PROVIDER.name]: { optional: true } },
    },
  },
];

describe.concurrent.each(LATER)(
  "gwen add at the question of $what",
  { timeout: 20_000 },
  ({ there, next, listed, add, before, at, said, more }) => {
    it.for(KEYS)("$key ends with 130 and says what is installed", async ({ keys }, { expect }) => {
      const game = await start(...there);
      const file = path.join(game, "package.json");
      const manifest: unknown = JSON.parse(await fs.readFile(file, "utf8"));
      await fs.writeFile(file, JSON.stringify(Object.assign({}, manifest, more)));
      await fs.writeFile(path.join(game, "gwen.config.ts"), listed);
      for (const each of next) await writePackage(path.join(game, "next", each.name), each);

      const end = await gwen(game, ["add", add], ...before, { at, keys });

      expect(end).toMatchObject(CLOSED);
      const last = end.said.slice(end.said.lastIndexOf(at));
      const state = said.length > 0 ? `Installed: ${said.join(", ")}. ${UNCHANGED}` : NOTHING;
      expect(last).toContain(`[GWEN:add] ${state}`);
      expect(await fs.readFile(path.join(game, "gwen.config.ts"), "utf8")).toBe(listed);
      // What it says is true.
      for (const name of said) {
        const copy = path.join(game, "node_modules", name, "package.json");
        expect(JSON.parse(await fs.readFile(copy, "utf8"))).toMatchObject({ name });
      }
    });
  },
);

it.concurrent.for([
  { without: "sound", says: '"sound" is not an optional slot of @fixture/hero' },
  { without: "pad", says: "@me/kit brings @fixture/hero. Leave out pad there" },
])(
  "--without $without: the error says what is installed",
  { timeout: 20_000 },
  async ({ without, says }, { expect }) => {
    const game = await start({ ...HERO_WITH_SLOT, version: "2.0.0" }, WITH_HERO, PAD);
    await fs.writeFile(path.join(game, "gwen.config.ts"), config(WITH_HERO.name));
    await writePackage(path.join(game, "next", HERO.name), { ...HERO_WITH_SLOT, version: "1.0.0" });

    const end = await gwen(game, ["add", HERO.name, "--without", without, "--yes"]);

    expect(end.code).toBe(1);
    expect(end.said).toContain(says);
    expect(end.said).toContain(`Installed: ${HERO.name}. ${UNCHANGED}`);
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
