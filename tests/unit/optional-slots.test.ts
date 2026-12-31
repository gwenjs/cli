/** The optional slots of a kit, as `gwen add` reads them. Real: the kits, and the reader of gwen. */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isWithin,
  optionsWithout,
  readSlots,
  type OptionalSlot,
} from "../../src/core/optional-slots.js";
import { writePackage } from "../npm-registry.js";
import { KIT, optionalPackages } from "../optional-kits.js";

const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));

let game: string;

beforeEach(async () => {
  await fs.mkdir(GENERATED, { recursive: true });
  game = await fs.mkdtemp(path.join(GENERATED, "slots-"));
  await install();
  await config("export default { modules: [] };\n");
});

afterEach(() => fs.rm(game, { recursive: true, force: true }));

const config = (text: string) => fs.writeFile(path.join(game, "gwen.config.ts"), text);
/** Gives the game these packages alone, in the first version of the fixtures. */
async function install(...names: string[]): Promise<void> {
  for (const name of names) {
    const found = optionalPackages.find((each) => each.name === name);
    if (found === undefined) throw new Error(`no ${name}`);
    await writePackage(path.join(game, "node_modules", name), found);
  }
  const dependencies = Object.fromEntries(names.map((name) => [name, "^1.0.0"]));
  const manifest = JSON.stringify({ type: "module", dependencies });
  await fs.writeFile(path.join(game, "package.json"), manifest);
}
/** Makes `game` the repository of the kit, which nothing installs. Gives a game in it, with no `package.json`. */
async function gameOfKit(): Promise<string> {
  await install(KIT, "@me/pad", "@me/camera", "@me/sound");
  const installed = path.join(game, "node_modules", KIT);
  await fs.cp(installed, game, { recursive: true });
  await fs.rm(installed, { recursive: true });
  const inner = path.join(game, "playground");
  await fs.mkdir(inner);
  await fs.copyFile(path.join(game, "gwen.config.ts"), path.join(inner, "gwen.config.ts"));
  return inner;
}
const ALL_ON = [
  { name: "camera", state: "on" },
  { name: "sound", state: "on" },
];
const read = async (kit: string, left: OptionalSlot[] = []) =>
  (await readSlots(kit, game, left)).slots;
const states = (slots: readonly OptionalSlot[]) =>
  Object.fromEntries(slots.map(({ name, state }) => [name, state]));
const named = (slots: readonly OptionalSlot[], ...names: string[]) =>
  slots.filter(({ name }) => names.includes(name));

describe("readSlots", () => {
  it("gives the slots that are on, and what the others miss", async () => {
    await install(KIT, "@me/pad", "@me/camera");

    const { slots, listedAt } = await readSlots(KIT, game, []);

    expect(listedAt).toBeUndefined();
    expect(slots).toMatchObject([
      { name: "camera", package: "@me/camera", state: "on", problem: undefined },
      { name: "sound", package: "@me/sound", state: "missing", issue: { askedBy: KIT } },
    ]);
    expect(slots[1]?.problem).toContain("@me/sound is not installed");
  });

  it("turns off the slots that are left out, in the kit that holds them", async () => {
    await install("@me/world", KIT, "@me/pad", "@me/camera", "@me/sound");
    const before = await read("@me/world");
    expect(states(before)).toEqual({ "my-kit": "on", "my-kit.camera": "on", "my-kit.sound": "on" });

    const camera = named(before, "my-kit.camera");
    expect(states(await read("@me/world", camera))).toMatchObject({
      "my-kit.camera": "off",
      "my-kit.sound": "on",
    });
    expect(states(await read("@me/world", named(before, "my-kit")))).toEqual({ "my-kit": "off" });
  });

  it("a kit that comes by two slots: its slots move, and keep their id", async () => {
    await install("@me/diamond", KIT, "@me/diver", "@me/pad", "@me/camera", "@me/sound");
    const before = await read("@me/diamond");

    const after = await read("@me/diamond", named(before, "a"));

    const [camera] = named(before, "a.camera");
    const [moved] = named(after, "b.kit.camera");
    expect(camera).toBeDefined();
    expect(moved?.id).toBe(camera?.id);
    expect(moved?.at).not.toBe(camera?.at);
  });

  it("a slot that is left out with its kit comes back by the other way: left out there, it is off", async () => {
    await install("@me/diamond", KIT, "@me/diver", "@me/pad", "@me/camera", "@me/sound");
    const left = named(await read("@me/diamond"), "a", "a.camera");
    const ids = new Set(left.map(({ id }) => id));

    const again = (await read("@me/diamond", left)).filter(({ id }) => ids.has(id));

    expect(states(again)).toEqual({ a: "off", "b.kit.camera": "on" });
    expect(states(await read("@me/diamond", again))).toMatchObject({ "b.kit.camera": "off" });
    expect(optionsWithout(again)).toBe(
      "{ modules: { a: false, b: { modules: { kit: { modules: { camera: false } } } } } }",
    );
  });

  it("an install gives the kit another place: its slots keep their id, and the old place works", async () => {
    await install("@me/two", "@me/right", KIT, "@me/pad", "@me/camera", "@me/sound");
    const before = named(await read("@me/two"), "b.kit.camera");
    expect(states(before)).toEqual({ "b.kit.camera": "on" });

    await install("@me/two", "@me/right", "@me/left", KIT, "@me/pad", "@me/camera", "@me/sound");

    const [after] = named(await read("@me/two", before), "a.kit.camera");
    expect(after).toMatchObject({ id: before[0]?.id, state: "off" });
  });

  it("an install brings a kit that turns off a slot: it is off, at its place", async () => {
    await install("@me/mixed", KIT, "@me/pad", "@me/camera", "@me/sound");
    const before = named(await read("@me/mixed"), "a.camera");
    expect(states(before)).toEqual({ "a.camera": "on" });

    await install("@me/mixed", "@me/calm", KIT, "@me/pad", "@me/camera", "@me/sound");

    const after = named(await read("@me/mixed"), "a.camera");
    expect(after).toMatchObject([{ id: before[0]?.id, state: "off" }]);
  });

  it("two kits with a slot of the same name: each slot has its id", async () => {
    await install("@me/pair", KIT, "@me/pad");

    const slots = await read("@me/pair");

    expect(slots.map(({ name }) => name)).toEqual(["camera", "kit", "kit.camera", "kit.sound"]);
    expect(new Set(slots.map(({ id }) => id)).size).toBe(4);
  });

  it("a kit of the config: reads the call of the author, and gives its index", async () => {
    await install(KIT, "@me/pad", "@me/base", "@me/sound");
    await config(
      `import base from "@me/base/module";\nimport platformer from "${KIT}/module";\n` +
        "export default { modules: [base(), platformer({ modules: { camera: false } })] };\n",
    );

    const { slots, listedAt } = await readSlots(KIT, game, []);

    expect(listedAt).toBe(1);
    expect(states(slots)).toEqual({ camera: "off", sound: "on" });
  });

  it("a kit of the config whose name is not the one of its package: gives its index", async () => {
    await install(KIT, "@me/pad", "@me/sound");
    const file = path.join(game, "node_modules", KIT, "module.js");
    const code = await fs.readFile(file, "utf8");
    await fs.writeFile(file, code.replace(`name: "${KIT}"`, 'name: "platformer"'));
    await config(
      `import platformer from "${KIT}/module";\nexport default { modules: [platformer()] };\n`,
    );

    expect((await readSlots(KIT, game, [])).listedAt).toBe(0);
  });

  it("another kit misses the same package: gives what this kit asks for", async () => {
    await install("@me/film", KIT, "@me/pad");
    await config('import film from "@me/film/module";\nexport default { modules: [film()] };\n');

    const [camera] = named(await read(KIT), "camera");

    expect(camera?.issue).toMatchObject({ package: "@me/camera", askedBy: KIT });
    expect(camera?.problem).toContain("^1.0.0");
  });

  it("the module of a slot throws: says why", async () => {
    await install(KIT, "@me/pad", "@me/camera", "@me/sound");
    const file = path.join(game, "node_modules/@me/camera/module.js");
    await fs.writeFile(file, 'throw new Error("no lens");');

    const [camera] = named(await read(KIT), "camera");

    expect(camera?.problem).toContain("no lens");
  });

  it("the kit is in the node_modules of a folder above", async () => {
    await install(KIT, "@me/pad", "@me/camera", "@me/sound");
    const inner = path.join(game, "games/one");
    await fs.mkdir(inner, { recursive: true });
    for (const file of ["package.json", "gwen.config.ts"]) {
      await fs.copyFile(path.join(game, file), path.join(inner, file));
    }

    expect(states((await readSlots(KIT, inner, [])).slots)).toEqual({ camera: "on", sound: "on" });
  });

  it("the game is in the repository of the kit: reads the kit there", async () => {
    const inner = await gameOfKit();

    for (const folder of [game, inner]) {
      await expect(readSlots(KIT, folder, [])).resolves.toMatchObject({ slots: ALL_ON });
    }
  });

  it("a game with its own package.json there: the kit has to be installed, as for an import", async () => {
    const inner = await gameOfKit();
    await fs.writeFile(path.join(inner, "package.json"), '{ "type": "module" }');
    const link = path.join(inner, "node_modules", KIT);
    const missing = path.join(link, "package.json");

    await expect(readSlots(KIT, inner, [])).rejects.toThrow(`'${missing}'`);
    await fs.mkdir(path.dirname(link), { recursive: true });
    await fs.symlink(game, link);
    await expect(readSlots(KIT, inner, [])).resolves.toMatchObject({ slots: ALL_ON });
  });

  it("the package.json of the game is not JSON: says which file", async () => {
    await install(KIT, "@me/pad", "@me/camera", "@me/sound");
    await fs.writeFile(path.join(game, "package.json"), "{ nope");

    await expect(read(KIT)).rejects.toThrow(
      `The nearest package.json of the game, or the one of ${KIT}, is not JSON: `,
    );
  });

  it("a package whose module entry is no module value has no slot", async () => {
    await install("@me/base");
    await fs.writeFile(path.join(game, "node_modules/@me/base/module.js"), "export default {};");

    expect(await read("@me/base")).toEqual([]);
  });

  it("throws when the kit has an error that hides its slots", async () => {
    await install(KIT, "@me/pad");
    const file = path.join(game, "node_modules", KIT, "module.js");
    const code = await fs.readFile(file, "utf8");
    await fs.writeFile(
      file,
      code.replace(
        "modules: () => (",
        'modules: () => { throw new Error("no slots today"); }, x: () => (',
      ),
    );

    await expect(read(KIT)).rejects.toThrow(
      'expected `modules()` that gives its modules, received modules() of "@me/platformer" threw: no slots today',
    );
  });

  it("throws when a slot brings the kit again", async () => {
    await install("@me/ring", "@me/back");

    await expect(read("@me/ring")).rejects.toThrow(
      'expected modules that do not bring each other, received "@me/ring" brings "@me/back" brings "@me/ring"',
    );
  });

  it("throws when modules of the config bring each other, as gwen then reads no kit", async () => {
    await install("@me/ring", "@me/back", KIT, "@me/pad", "@me/camera", "@me/sound");
    await config('import ring from "@me/ring/module";\nexport default { modules: [ring()] };\n');

    await expect(read(KIT)).rejects.toThrow("expected modules that do not bring each other");
  });

  it("a kit that refuses its options: gives its slots", async () => {
    await install(KIT, "@me/pad", "@me/camera", "@me/sound");
    const file = path.join(game, "node_modules", KIT, "module.js");
    const code = await fs.readFile(file, "utf8");
    const validate = 'validate: () => [{ path: "", expected: "a level" }]';
    await fs.writeFile(file, code.replace("setup() {}", `${validate}, setup() {}`));

    expect(states(await read(KIT))).toEqual({ camera: "on", sound: "on" });
  });

  it("a kit with no slot, and a module in it that needs an option: has no slot", async () => {
    await install("@me/lens", "@me/camera");
    for (const name of ["@me/lens", "@me/camera"]) {
      const file = path.join(game, "node_modules", name, "module.js");
      const code = await fs.readFile(file, "utf8");
      const validate = 'validate: () => [{ path: "level", expected: "a number" }]';
      await fs.writeFile(file, code.replace("setup() {}", `${validate}, setup() {}`));
    }

    expect(await read("@me/lens")).toEqual([]);
  });

  it("throws when the package is not there", async () => {
    const file = path.join(game, "node_modules/@me/nothing/package.json");
    await expect(read("@me/nothing")).rejects.toThrow(`'${file}'`);
  });

  it("throws when the config does not load", async () => {
    await install("@me/pad");
    await config("nope();");

    await expect(read("@me/pad")).rejects.toThrow("nope is not defined");
  });
});

describe("optionsWithout", () => {
  it("writes each slot in the kit that holds it, with quotes when the name needs them", async () => {
    await install("@me/world", KIT, "@me/pad");
    const slots = await read("@me/world");

    expect(optionsWithout([])).toBe("");
    expect(optionsWithout(named(slots, "my-kit.camera", "my-kit.sound"))).toBe(
      '{ modules: { "my-kit": { modules: { camera: false, sound: false } } } }',
    );
    expect(optionsWithout(slots)).toBe('{ modules: { "my-kit": false } }');
  });
});

describe("isWithin", () => {
  it("takes the slot and what it holds, not a slot whose name starts with its name", async () => {
    await install("@me/dots", "@me/world", KIT, "@me/pad");
    const [a, ab] = await read("@me/dots");
    const [kit, camera] = await read("@me/world");
    if (!a || !ab || !kit || !camera) throw new Error("a slot is not there");

    expect([a.name, ab.name, camera.name]).toEqual(["a", "a.b", "my-kit.camera"]);
    expect([isWithin(a, a), isWithin(ab, a)]).toEqual([true, false]);
    expect([isWithin(camera, kit), isWithin(kit, camera)]).toEqual([true, false]);
  });
});
