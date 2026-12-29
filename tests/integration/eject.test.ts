/**
 * `gwen eject <kit> <actor>`: the real command, in a game that has a kit. The kit is a fixture with
 * another name than the ones of GWEN: the command knows no kit.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeTmpDir } from "../utils.js";

const BIN = fileURLToPath(new URL("../../bin.js", import.meta.url));
const HERO = `// Copied from @me/kit 1.2.3.\nexport const Hero   =  'as the kit wrote it';\n`;

let root: string;
let game: string;

async function write(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), content);
}

const kit = (gwen: unknown, folder = "game/node_modules/@me/kit") =>
  write(`${folder}/package.json`, JSON.stringify({ name: "@me/kit", version: "1.2.3", gwen }));
const eject = (file: string, name = "Hero") =>
  kit({ type: "kit", eject: { [name]: { file, from: "@me/kit/player" } } });

beforeEach(async () => {
  root = makeTmpDir();
  game = path.join(root, "game");
  await kit({
    type: "kit",
    eject: {
      Hero: { file: "./dist/eject/Hero.ts", from: "@me/kit/player" },
      Coin: { file: "./dist/eject/Coin.ts", from: "@me/kit/actors" },
    },
  });
  await write("game/node_modules/@me/kit/dist/eject/Hero.ts", HERO);
  await write("game/node_modules/@me/kit/dist/eject/Coin.ts", "export const Coin = 1;\n");
});

afterEach(() => fs.rm(root, { recursive: true, force: true }));

/** Runs `gwen eject` to its end, in the game. */
async function gwen(...args: string[]) {
  const child = spawn(process.execPath, [BIN, "eject", ...args], {
    cwd: game,
    env: { ...process.env, GWEN_CLI_FORCE_JITI: "1", NO_COLOR: "1", COLUMNS: "1000" },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 20_000,
  });
  const [out, error] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);
  return { code: child.exitCode, out, error: error.replace(/\s+/g, " ").trim() };
}

const copied = (name = "Hero") =>
  fs.readFile(path.join(game, "src/actors", `${name}.ts`), "utf8").catch(() => "no file");

describe("gwen eject", { timeout: 60_000 }, () => {
  it("copies the file of the kit as it is", async () => {
    expect(await gwen("@me/kit", "Hero")).toMatchObject({ code: 0, error: "" });
    expect(await copied()).toBe(HERO);
    expect(await fs.readdir(path.join(game, "src/actors"))).toEqual(["Hero.ts"]);
  });

  it("finds a kit that a workspace installs above the game", async () => {
    await fs.rename(path.join(game, "node_modules"), path.join(root, "node_modules"));
    expect(await gwen("@me/kit", "Hero")).toMatchObject({ code: 0 });
    expect(await copied()).toBe(HERO);
  });

  it("finds a kit behind a link, as pnpm installs it", async () => {
    await fs.rename(path.join(game, "node_modules/@me/kit"), path.join(root, "store"));
    await fs.symlink(path.join(root, "store"), path.join(game, "node_modules/@me/kit"), "dir");
    expect(await gwen("@me/kit", "Hero")).toMatchObject({ code: 0 });
    expect(await copied()).toBe(HERO);
  });

  it("shows each line to change, and changes none", async () => {
    const scene = `import { Coin } from "@me/kit/actors";
import { Hero } from "@me/kit/player";
export const Level = [Coin, Hero];\n`;
    const deep = `import { Hero as Player, walk } from '@me/kit/player'\nexport default [Player, walk]\n`;
    await write("game/src/scenes/Level.ts", scene);
    await write("game/src/scenes/deep/Boss.ts", deep);
    await write(
      "game/src/all.js",
      `export { Coin } from "@me/kit/actors";\nexport {\n  Hero,\n} from "@me/kit/player";\n`,
    );
    await write("game/src/scenes/Menu.ts", `// import { Hero } from "@me/kit/player";\n`);
    const { code, out } = await gwen("@me/kit", "Hero");
    expect(code).toBe(0);
    expect(out).toContain(`src/scenes/Level.ts:2
  - import { Hero } from "@me/kit/player";
  + import { Hero } from "../actors/Hero";`);
    expect(out).toContain(`src/scenes/deep/Boss.ts:1
  - import { Hero as Player, walk } from '@me/kit/player'
  + import { walk } from '@me/kit/player'
  + import { Hero as Player } from '../../actors/Hero'`);
    expect(out).toContain(`src/all.js:2
  - export {
  -   Hero,
  - } from "@me/kit/player";
  + export { Hero } from "./actors/Hero";`);
    expect(out).not.toContain("Menu.ts");
    expect(await fs.readFile(path.join(game, "src/scenes/Level.ts"), "utf8")).toBe(scene);
    expect(await fs.readFile(path.join(game, "src/scenes/deep/Boss.ts"), "utf8")).toBe(deep);
  });

  it("shows the line of a scene when no file imports the actor", async () => {
    await write("game/src/scenes/Level.ts", `import { Coin } from "@me/kit/actors";\n`);
    const { out } = await gwen("@me/kit", "Hero");
    expect(out).toContain(`No file of src/ imports it by its name. In a scene, it is:

src/scenes/
  - import { Hero } from "@me/kit/player";
  + import { Hero } from "../actors/Hero";`);
  });

  it.each([
    [
      "a comment after the last name",
      `import {\n  walk,\n  Hero, // the player\n} from "@me/kit/player";`,
      [`{ walk } from "@me/kit/player";`, `{ Hero } from "./actors/Hero";`],
    ],
    [
      "a comment before the name",
      `import { // the player\n  Hero } from "@me/kit/player";`,
      [`{ Hero } from "./actors/Hero";`],
    ],
    [
      "a default name and a type",
      `import Kit, { Hero, type HeroProps } from "@me/kit/player"`,
      [`Kit, { type HeroProps } from "@me/kit/player"`, `{ Hero } from "./actors/Hero"`],
    ],
    [
      "types only",
      `import type { Hero, HeroProps } from "@me/kit/player";`,
      [`type { HeroProps } from "@me/kit/player";`, `type { Hero } from "./actors/Hero";`],
    ],
    ["no space", `import{Hero}from"@me/kit/player"`, [`{ Hero } from "./actors/Hero"`]],
  ])("reads an import with %s", async (_what, line, after) => {
    // A comment that holds an import is not one. The file is the one of a Windows editor.
    const text = `/*\nimport { Hero } from "@me/kit/player";\n*/\n  ${line}\n`;
    await write("game/src/main.ts", text.replaceAll("\n", "\r\n"));
    const { out } = await gwen("@me/kit", "Hero");
    const shown = [
      ...line.split("\n").map((part) => `  - ${part}`),
      ...after.map((part) => `  + import ${part}`),
    ];
    expect(out).toContain(`its import:\n\nsrc/main.ts:4\n${shown.join("\n")}\n`);
  });

  it("writes nothing when it cannot read the game", async () => {
    await write("game/src/scenes/Level.ts", "");
    // A link to itself.
    await fs.symlink("Loop.ts", path.join(game, "src/Loop.ts"));
    const { code, error } = await gwen("@me/kit", "Hero");
    expect(code).toBe(1);
    expect(error).toContain("ELOOP");
    expect(await copied()).toBe("no file");
  });

  it("passes a link to no file and a folder with the name of a file", async () => {
    await write("game/src/gen.ts/Level.ts", `import { Hero } from "@me/kit/player";\n`);
    await fs.symlink(path.join(root, "gone.ts"), path.join(game, "src/Old.ts"));
    const { code, out } = await gwen("@me/kit", "Hero");
    expect(code).toBe(0);
    expect(out).toContain("src/gen.ts/Level.ts:1");
    expect(await copied()).toBe(HERO);
  });

  it("never writes over a file, and says which one is there", async () => {
    await write("game/src/actors/Hero.ts", "mine");
    const { code, error } = await gwen("@me/kit", "Hero");
    expect(code).toBe(4);
    expect(error).toContain("src/actors/Hero.ts is already there. Nothing was written.");
    expect(await copied()).toBe("mine");
  });

  it("does not follow a link that is at the place of the copy", async () => {
    await fs.mkdir(path.join(game, "src/actors"), { recursive: true });
    await fs.symlink(path.join(root, "outside.ts"), path.join(game, "src/actors/Hero.ts"));
    expect(await gwen("@me/kit", "Hero")).toMatchObject({ code: 4 });
    expect(await fs.readdir(root)).toEqual(["game"]);
  });

  it.each([
    ["an unknown actor", ["Boss"], "@me/kit has no actor Boss to copy. It has: Coin, Hero."],
    ["a name of every object", ["toString"], "has no actor toString to copy. It has: Coin, Hero."],
    ["no actor", [], "Say which actor of @me/kit to copy: Coin, Hero."],
  ])("%s gives the list of those that exist", async (_what, args, message) => {
    const { code, error } = await gwen("@me/kit", ...args);
    expect(code).toBe(4);
    expect(error).toContain(message);
    expect(await copied(args[0])).toBe("no file");
  });

  it.each(["@me/absent", "../kit", "."])("%s is not installed", async (name) => {
    const { code, error } = await gwen(name, "Hero");
    expect(code).toBe(4);
    expect(error).toContain(`${name} is not installed in this game.`);
  });

  it("a package with no actor to copy says so", async () => {
    await kit({ type: "kit" });
    const { code, error } = await gwen("@me/kit", "Hero");
    expect(code).toBe(4);
    expect(error).toContain("@me/kit has no actor to copy.");
  });

  it.each([
    ["is not JSON", "{", "The package.json of @me/kit is not valid JSON."],
    [
      "gives no entry for the actor",
      `{ "gwen": { "eject": { "Hero": { "file": "./dist/eject/Hero.ts" } } } }`,
      '@me/kit must give "file" and "from" for Hero in gwen.eject.',
    ],
  ])("a manifest that %s is an error of the kit", async (_what, manifest, message) => {
    await write("game/node_modules/@me/kit/package.json", manifest);
    const { code, error } = await gwen("@me/kit", "Hero");
    expect(code).toBe(4);
    expect(error).toContain(message);
    expect(await copied()).toBe("no file");
  });

  it("refuses a file outside the kit", async () => {
    await write("game/node_modules/@me/secret.ts", "secret");
    await eject("../secret.ts");
    const { code, error } = await gwen("@me/kit", "Hero");
    expect(code).toBe(4);
    expect(error).toContain("the file of Hero is outside @me/kit: ../secret.ts");
    expect(await copied()).toBe("no file");
  });

  it("refuses a link that goes out of the kit", async () => {
    await write("secret.ts", "secret");
    const link = path.join(game, "node_modules/@me/kit/dist/eject/Link.ts");
    await fs.symlink(path.join(root, "secret.ts"), link);
    await eject("./dist/eject/Link.ts");
    const { code, error } = await gwen("@me/kit", "Hero");
    expect(code).toBe(4);
    expect(error).toContain("the file of Hero is outside @me/kit: ./dist/eject/Link.ts");
    expect(await copied()).toBe("no file");
  });

  it.each(["./dist/eject/None.ts", "./dist/eject"])("the kit does not ship %s", async (file) => {
    await eject(file);
    const { code, error } = await gwen("@me/kit", "Hero");
    expect(code).toBe(4);
    expect(error).toContain(`@me/kit does not ship the file of Hero: ${file}`);
  });

  it("refuses an actor whose name goes out of src/actors", async () => {
    await eject("./dist/eject/Hero.ts", "../../Hero");
    const { code, error } = await gwen("@me/kit", "../../Hero");
    expect(code).toBe(4);
    expect(error).toContain('"../../Hero" is not the name of an actor');
    expect(await fs.readdir(game)).toEqual(["node_modules"]);
  });
});
