/**
 * Real `gwen build` and `gwen dev` of a game with a kit linked from its `.ts` sources. A "hard" file has an
 * import with no extension and an enum: Node does not read it, jiti does.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { serveGwen, type GwenServer } from "../gwen-server.js";
import { linkModules } from "../link-modules.js";
import { runGwen } from "../run-gwen.js";

const KIT = 'import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";';
const HARD = 'import { Side } from "./side";\nenum Own { Is = 1 }\nvoid [Side.Left, Own.Is];';
let work: string;
let game: string;
let log: string;
let server: GwenServer | undefined;

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-linked-"));
  game = path.join(work, "game");
  log = path.join(work, "log");
  const dependencies = { "@gwenjs/app": "*", "@gwenjs/core": "*", a: "*", b: "*" };
  await write("game/package.json", JSON.stringify({ type: "module", dependencies }));
  await write("game/side.ts", "export enum Side { Left }\n");
  await write(
    "game/src/scenes/Main.ts",
    `import { defineScene } from "@gwenjs/core/scene";
import { mark } from "b";
export default defineScene("Main", () => console.log(mark));
`,
  );
  await linkModules(game);
  await write("log", "");
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  await fs.rm(work, { recursive: true, force: true });
});

async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(work, file)), { recursive: true });
  await fs.writeFile(path.join(work, file), text);
}

const lines = async () => (await fs.readFile(log, "utf8")).split("\n").filter(Boolean);

/** The package `name` in its own folder, with a link in the game, or a copy of it when it is `installed`. */
async function addKit(name: "a" | "b", ext: "ts" | "js", code: string, installed = false) {
  const exports = { ".": `./index.${ext}`, "./module": `./module.${ext}` };
  const peers =
    name === "a"
      ? { peerDependencies: { b: "*" }, peerDependenciesMeta: { b: { optional: true } } }
      : {};
  const manifest = { name, version: "1.0.0", type: "module", exports, ...peers };
  await write(`${name}/package.json`, JSON.stringify(manifest));
  await write(`${name}/index.${ext}`, 'export const mark = "the mark of the kit";\n');
  if (ext === "ts") await write(`${name}/side.ts`, "export enum Side { Left }\n");
  await write(`${name}/module.${ext}`, code);
  await linkModules(path.join(work, name));
  if (name === "a") await fs.symlink(path.join(work, "b"), path.join(work, "a/node_modules/b"));
  const to = path.join(game, "node_modules", name);
  if (installed)
    await fs.cp(path.join(work, name), to, { recursive: true, verbatimSymlinks: true });
  else await fs.symlink(path.join(work, name), to);
}

/** The kit B in `version`. It logs each time that it is read, set up by the config, and checked by a scene. */
const kitB = (version: number, hard: boolean) => `${KIT}
import { appendFileSync } from "node:fs";
${hard ? HARD : ""}
const say = (what: string) => appendFileSync(${JSON.stringify(log)}, what + " ${version}\\n");
say("read");
const kit = defineGwenModule({ meta: { name: "b" }, defaults: { n: 0 }, setup: ({ n }) => say("config " + n) });
export default new Proxy(kit, {
  get(target, key) {
    if (key === "meta") say("meta");
    return Reflect.get(target, key);
  },
});
`;

const BRINGS_B = `${KIT}
import b from "b/module";
export default defineGwenModule({ meta: { name: "a" }, defaults: { n: 0 }, modules: ({ n }) => ({ b: b({ n }) }), setup() {} });
`;
const CAN_BRING_B = `${KIT}
const load = async () => (await import("b/module")).default({ n: 5 });
export default defineGwenModule({ meta: { name: "a" }, modules: () => ({ b: optionalModule(load, { package: "b" }) }), setup() {} });
`;
/**
 * Writes the config beside, then puts it in place: a file that `gwen dev` reads between the two steps
 * of a plain write is empty, and the save can be lost (gwenjs/gwen#2492).
 */
async function writeConfig(kit: "a" | "b", options: string, hard = false) {
  await write(
    "game/gwen.config.next",
    `import kit from "${kit}/module";\n${hard ? HARD : ""}\nexport default { modules: [kit(${options})] };\n`,
  );
  await fs.rename(path.join(game, "gwen.config.next"), path.join(game, "gwen.config.ts"));
}

const fetchScene = () => fetch(new URL("/src/scenes/Main.ts", server?.url));

/** Starts `gwen dev` and asks for the scene, which reads the kit. Returns what the kit logged. */
async function start() {
  const before = (await lines()).length;
  server = await serveGwen("dev", game);
  await fetchScene();
  return (await lines()).slice(before);
}

const OPTIONAL = (["ts, linked", "js, linked", "js, installed"] as const).flatMap((a) =>
  [false, true].flatMap((config) => [false, true].map((b) => ({ a, config, b }))),
);

it.each(OPTIONAL)(
  "an optional kit in .ts builds, for a kit in $a; hard to read: the config $config, the optional kit $b",
  async ({ a, config, b }) => {
    await addKit("b", "ts", kitB(1, b));
    await addKit("a", a === "ts, linked" ? "ts" : "js", CAN_BRING_B, a === "js, installed");
    await writeConfig("a", "", config);

    const { code, out, error } = await runGwen(game, "build");

    expect(out + error).not.toContain("Failed to load");
    expect(code).toBe(0);
    expect(await lines()).toContain("config 5 1");
    expect((await lines()).filter((line) => line.startsWith("read"))).toEqual(["read 1"]);
  },
);

it("a game and an optional kit with no module type build, with one warning of Node for each", async () => {
  await addKit("b", "ts", `import { Side } from "./side.js";\nvoid Side.Left;\n${kitB(1, false)}`);
  await addKit("a", "js", CAN_BRING_B);
  await writeConfig("a", "");
  const typeless = ["b/package.json", "game/package.json"];
  for (const file of typeless) {
    const manifest = JSON.parse(await fs.readFile(path.join(work, file), "utf8"));
    await write(file, JSON.stringify({ ...manifest, type: undefined }));
  }

  const { code, out, error } = await runGwen(game, "build");

  expect(code).toBe(0);
  expect(await lines()).toContain("config 5 1");
  const said = (out + error).split("\n");
  expect(said.filter((line) => /warning:/i.test(line))).toHaveLength(typeless.length);
  const root = await fs.realpath(work);
  expect(said.filter((line) => line.startsWith("To eliminate this warning")).sort()).toEqual(
    typeless.map((file) => expect.stringContaining(` to ${path.join(root, file)}.`)),
  );
});

// A `load` hook, even an empty one, stops this kit in Node 22.18.0, the oldest one that `engines` takes.
it("an optional published kit builds, when it reads a .json that a CommonJS file reads again", async () => {
  await write("b/data.json", '{ "version": 1 }\n');
  await write("b/again.cjs", 'exports.version = require("./data.json").version;\n');
  const code = `${KIT}
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
createRequire(import.meta.url)("./data.json");
const { version } = await import("./again.cjs");
const setup = ({ n }) => appendFileSync(${JSON.stringify(log)}, "config " + n + " " + version + "\\n");
export default defineGwenModule({ meta: { name: "b" }, defaults: { n: 0 }, setup });
`;
  await addKit("b", "js", code, true);
  await addKit("a", "js", CAN_BRING_B, true);
  // `a` finds the installed `b`, and not its sources.
  await fs.rm(path.join(game, "node_modules/a/node_modules/b"));
  await writeConfig("a", "");

  const { code: end, out, error } = await runGwen(game, "build");

  expect(out + error).not.toContain("Failed to load");
  expect(end).toBe(0);
  expect(await lines()).toContain("config 5 1");
});

// A kit that another one brings stays as the start of `gwen dev` read it: the next start reads it again.
it.each([
  { what: "listed, that Node reads", kit: "b", hard: false, installed: false, now: 2 },
  { what: "listed, hard to read", kit: "b", hard: true, installed: false, now: 2 },
  { what: "that a linked kit brings", kit: "a", hard: true, installed: false, now: 1 },
  { what: "that an installed kit brings", kit: "a", hard: true, installed: true, now: 1 },
] as const)(
  "gwen dev has one version of a changed kit, $now when the config is saved, 2 after a new start: $what",
  async ({ kit, hard, installed, now }) => {
    await addKit("b", "ts", kitB(1, hard));
    if (kit === "a") await addKit("a", "js", BRINGS_B, installed);
    await writeConfig(kit, "{ n: 5 }");
    expect(await start()).toContain("config 5 1");

    const before = (await lines()).length;
    await write("b/module.ts", kitB(2, hard));
    await writeConfig(kit, "{ n: 6 }");
    const since = async () => (await lines()).slice(before);
    const withOutput = (cause: unknown) => {
      throw new Error(`gwen dev printed:\n${server?.printed()}`, { cause });
    };
    await vi
      .waitFor(async () => expect((await since()).join()).toContain("config 6"), 4_000)
      .catch(withOutput);
    // The old server can still answer, and it does not check the kit again.
    await vi
      .waitFor(async () => {
        await fetchScene();
        expect((await since()).join()).toContain("meta");
      }, 4_000)
      .catch(withOutput);

    // The config and the scene: no line of the other version.
    const saved = await since();
    expect(saved).toEqual(expect.arrayContaining([`config 6 ${now}`, `meta ${now}`]));
    expect(saved.filter((line) => !line.endsWith(` ${now}`))).toEqual([]);

    await server?.close();
    const again = await start();
    expect(again).toEqual(expect.arrayContaining(["config 6 2", "meta 2"]));
    expect(again.filter((line) => !line.endsWith(" 2"))).toEqual([]);
  },
  // Past the limit, the test would go on after `afterEach`, and leave a server open.
  30_000,
);

it.each(["build", "dev"])(
  "gwen %s says once the error of a kit, with its name and its file",
  async (command) => {
    await addKit("b", "ts", `${KIT}\nthrow new Error("boom of the kit");\n`);
    await writeConfig("b", "");

    const { out, error } = await runGwen(game, command);

    const said = (out + error).split("\n").filter((line) => line.includes("boom of the kit"));
    expect(said).toEqual([expect.stringContaining('"b"')]);
    expect(said[0]).toContain(path.join(await fs.realpath(work), "b/module.ts"));
  },
);
