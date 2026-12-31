/**
 * The question of `gwen add` for a kit with optional slots, at a terminal.
 *
 * Real: the kits and the reader of gwen. Stood in for: the package manager and the terminal
 * (`tests/integration/add-optional.test.ts` runs the real command).
 */

import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runInstall } from "../../src/utils/package-manager.js";
import { writePackage } from "../npm-registry.js";
import { add, answer, CONFIG, config, game, install, installs, said } from "../optional-game.js";
import { KIT, optionalPackages } from "../optional-kits.js";

vi.mock("../../src/utils/package-manager.js", async (load) => ({
  ...(await load<typeof import("../../src/utils/package-manager.js")>()),
  runInstall: vi.fn(),
}));

describe("gwen add of a kit with optional slots, at a terminal", () => {
  it("asks once, with every slot checked, and installs what is chosen", async () => {
    const prompt = answer(["camera"]);

    expect(await add()).toBe("exit 0");

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith(
      expect.stringContaining(KIT),
      expect.objectContaining({
        type: "multiselect",
        required: false,
        options: [
          { value: "camera", label: "camera (@me/camera)" },
          { value: "sound", label: "sound (@me/sound)" },
        ],
        initial: ["camera", "sound"],
      }),
    );
    expect(installs()).toEqual([[KIT], ["@me/pad@^1.0.0"], ["@me/camera@^1.0.0"]]);
    expect(await config()).toContain("platformer({ modules: { sound: false } })");
  });

  it.each([
    { game: "loads", text: CONFIG },
    {
      game: "does not load",
      text: 'import zoom from "@me/zoom/module";\nexport default { modules: [zoom()] };\n',
    },
  ])(
    "an old copy that the game does not list, and the game $game: reads the new one",
    async (row) => {
      await fs.writeFile(path.join(game, "gwen.config.ts"), row.text);
      await install([KIT, "@me/pad", "@me/zoom"]);
      const file = path.join(game, "node_modules", KIT, "module.js");
      const code = await fs.readFile(file, "utf8");
      await fs.writeFile(
        file,
        code.replace(/optionalModule\(.*?package: "[^"]*" \}\)/g, "undefined"),
      );
      const dependencies = { "@me/zoom": "^1.0.0" };
      const manifest = JSON.stringify({ type: "module", dependencies });
      await fs.writeFile(path.join(game, "package.json"), manifest);

      expect(await add(KIT, "--yes")).toBe("exit 0");

      expect(installs().flat()).toContain("@me/camera@^1.0.0");
    },
  );

  it("none is chosen: no third install", async () => {
    answer([]);

    expect(await add()).toBe("exit 0");

    expect(installs()).toEqual([[KIT], ["@me/pad@^1.0.0"]]);
    expect(await config()).toContain("platformer({ modules: { camera: false, sound: false } })");
  });

  it("the question is left with Ctrl+C: installs nothing more, and the config stays", async () => {
    const cancelled = Object.assign(new Error(), { name: "ConsolaPromptCancelledError" });
    const prompt = answer().mockRejectedValueOnce(cancelled);

    expect(await add()).toBe("exit 130");

    expect(prompt.mock.lastCall?.[1]).toMatchObject({ cancel: "reject" });
    expect(installs()).toEqual([[KIT], ["@me/pad@^1.0.0"]]);
    expect(said).toContain(`Installed: ${KIT}, @me/pad. The config is unchanged.`);
    expect(await config()).toBe(CONFIG);
  });

  it.each([
    { more: ["--yes"], call: "platformer()" },
    { more: ["--without", "camera"], call: "platformer({ modules: { camera: false } })" },
    { more: ["--without", " camera , sound "], call: "camera: false, sound: false" },
  ])("$more: asks nothing", async ({ more, call }) => {
    const prompt = answer();

    expect(await add(KIT, ...more)).toBe("exit 0");

    expect(prompt).not.toHaveBeenCalled();
    expect(await config()).toContain(call);
  });

  it("asks nothing for a kit with no optional slot", async () => {
    const prompt = answer();

    expect(await add("@me/pad")).toBe("exit 0");

    expect(prompt).not.toHaveBeenCalled();
    expect(await config()).toContain("pad()");
  });

  it("asks for the slots of a kit that a slot brings, after its install", async () => {
    const prompt = answer(["my-kit"], ["my-kit.sound"]);

    expect(await add("@me/world")).toBe("exit 0");

    expect(prompt).toHaveBeenCalledTimes(2);
    expect(installs()).toEqual([
      ["@me/world"],
      [`${KIT}@^1.0.0`],
      ["@me/pad@^1.0.0"],
      ["@me/sound@^1.0.0"],
    ]);
    expect(await config()).toContain(
      'world({ modules: { "my-kit": { modules: { camera: false } } } })',
    );
  });

  it("does not ask for a slot that a kit turns off", async () => {
    const prompt = answer(["my-kit.sound"]);

    expect(await add("@me/calm")).toBe("exit 0");

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt.mock.lastCall?.[1]).toMatchObject({ initial: ["my-kit.sound"] });
    expect(installs().flat()).not.toContain("@me/camera@^1.0.0");
    expect(await config()).toContain("calm()");
  });

  it.each([
    { how: "--without", more: ["--without", "my-kit"], answers: [] },
    { how: "the question", more: [], answers: [["my-kit.camera", "my-kit.sound"]] },
  ])("$how leaves out a kit that is there: its slots install nothing", async (row) => {
    await install([KIT, "@me/pad"]);
    answer(...row.answers);

    expect(await add("@me/world", ...row.more)).toBe("exit 0");

    expect(installs()).toEqual([["@me/world"]]);
    expect(await config()).toContain('world({ modules: { "my-kit": false } })');
  });

  it.each([
    { how: "--without", more: ["--without", "sound"], answers: [] },
    { how: "the question", more: [], answers: [["lens"]] },
  ])("a version is refused: the command to type again keeps the answer of $how", async (row) => {
    const camera = optionalPackages.find(({ version }) => version === "2.0.0");
    if (camera === undefined) throw new Error("no @me/camera 2.0.0");
    await writePackage(path.join(game, "node_modules/@me/camera"), camera);
    const dependencies = { "@me/camera": "^2.0.0" };
    await fs.writeFile(
      path.join(game, "package.json"),
      JSON.stringify({ type: "module", dependencies }),
    );
    answer(...row.answers).mockResolvedValue(false);

    expect(await add("@me/zoom", ...row.more)).toBe("exit 1");

    expect(installs()).toEqual([["@me/zoom"], ["@me/lens@^1.0.0"]]);
    expect(said).toContain('"gwen add @me/zoom --yes --without sound"');
    expect(await config()).toBe(CONFIG);
  });

  it.each([
    { more: ["--without"] },
    { more: ["--without="] },
    { more: ["--without", "--yes"] },
    { more: ["--without", "camera", "--without=sound"] },
  ])("$more: stops before any install", async ({ more }) => {
    expect(await add(KIT, ...more)).toBe("exit 1");

    expect(said).toContain("Give --without once, with the names");
    expect(installs()).toEqual([]);
  });

  it("a kit comes by a slot that is left out and by another: its slots are asked there", async () => {
    expect(await add("@me/diamond", "--without", "a,b.kit.sound")).toBe("exit 0");

    expect(await config()).toContain(
      "diamond({ modules: { a: false, b: { modules: { kit: { modules: { sound: false } } } } } })",
    );
    expect(installs().flat()).toContain("@me/camera@^1.0.0");
    expect(installs().flat()).not.toContain("@me/sound@^1.0.0");
  });

  describe("a kit that comes by two ways moves when one of them changes", () => {
    const all = [KIT, "@me/pad", "@me/camera", "@me/sound"];

    it("all is there: a name that shows once the other way is left out is accepted", async () => {
      await install(["@me/diver", ...all]);

      expect(await add("@me/diamond", "--without", "a,b.kit.sound")).toBe("exit 0");

      expect(await config()).toContain(
        "diamond({ modules: { a: false, b: { modules: { kit: { modules: { sound: false } } } } } })",
      );
    });

    it("an install moves a slot that is left out: it stays out, at its new place", async () => {
      await install(["@me/right", KIT, "@me/pad"]);

      expect(await add("@me/two", "--without", "b.kit.camera")).toBe("exit 0");

      expect(installs()).toEqual([["@me/two"], ["@me/left@^1.0.0", "@me/sound@^1.0.0"]]);
      expect(await config()).toContain(
        "two({ modules: { a: { modules: { kit: { modules: { camera: false } } } } } })",
      );
    });

    it.each([
      { there: [], how: "nothing is there" },
      { there: ["@me/right", KIT, "@me/pad"], how: "the slot has another name at the start" },
      { there: ["@me/right", ...all], how: "its package is there too" },
    ])("--without gives one config: $how", async ({ there }) => {
      await install(there);

      expect(await add("@me/two", "--without", "a.kit.sound")).toBe("exit 0");

      expect(installs().flat()).not.toContain("@me/sound@^1.0.0");
      expect(await config()).toContain(
        "two({ modules: { a: { modules: { kit: { modules: { sound: false } } } } } })",
      );
    });

    it("a name in a kit that is left out, not read there: stops, and names the other way", async () => {
      expect(await add("@me/diamond", "--without", "a,a.camera")).toBe("exit 1");

      expect(said).toContain(
        '"a.camera" is in a, which is left out: its slots are not read. Name b.kit.camera',
      );
      expect(installs().flat()).not.toContain("@me/camera@^1.0.0");
      expect(await config()).toBe(CONFIG);
    });

    it("a name in a kit that is left out, with no other way to it: changes nothing", async () => {
      expect(await add("@me/world", "--without", "my-kit,my-kit.camera")).toBe("exit 0");

      expect(await config()).toContain('world({ modules: { "my-kit": false } })');
    });

    it("an install moves the slots that are taken: they are not lost", async () => {
      await install(["@me/right", KIT, "@me/pad"]);

      expect(await add("@me/two", "--yes")).toBe("exit 0");

      expect(installs().flat()).toContain("@me/camera@^1.0.0");
      expect(await config()).toContain("two()");
    });

    it("another kit turns off a slot that is taken: it is not lost", async () => {
      await install(all);

      expect(await add("@me/mixed", "--yes")).toBe("exit 0");

      expect(installs()).toEqual([["@me/mixed"], ["@me/calm@^1.0.0"]]);
      expect(await config()).toContain("mixed()");
    });

    it("another kit turns off the slot that holds a slot that is taken: it is not lost", async () => {
      await install(["@me/world", ...all]);

      expect(await add("@me/far", "--yes")).toBe("exit 0");

      expect(installs()).toEqual([["@me/far"], ["@me/hush@^1.0.0"]]);
      expect(await config()).toContain("far()");
    });

    it("a slot is checked in a kit that is refused: it is asked the other way", async () => {
      await install(["@me/diver", ...all]);
      const prompt = answer(["a.camera", "a.sound", "b"], ["b.kit.camera"]);

      expect(await add("@me/diamond")).toBe("exit 0");

      expect(prompt).toHaveBeenCalledTimes(2);
      expect(await config()).toContain(
        "diamond({ modules: { a: false, b: { modules: { kit: { modules: { sound: false } } } } } })",
      );
    });

    it("a slot is refused in a kit that is refused: it is not asked again the other way", async () => {
      await install(["@me/diver", ...all]);
      const prompt = answer(["b"]);

      expect(await add("@me/diamond")).toBe("exit 0");

      expect(prompt).toHaveBeenCalledTimes(1);
      expect(await config()).toContain(
        "diamond({ modules: { a: false, b: { modules: { kit: { modules: { camera: false, sound: false } } } } } })",
      );
    });
  });

  it("gwen does not turn off a slot: stops, and does not ask for ever", async () => {
    const prompt = answer([]);

    expect(await add("@me/odd")).toBe("exit 1");

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(said).toContain("gwen does not turn off x.y, which is left out.");
    expect(await config()).toBe(CONFIG);
  });

  it("the slot brings the kit again: stops, as the game would not load", async () => {
    expect(await add("@me/ring", "--yes")).toBe("exit 1");

    expect(said).toContain('received "@me/ring" brings "@me/back" brings "@me/ring"');
    expect(await config()).toBe(CONFIG);
  });

  it("a slot with a dot in its name is not in the slot before the dot", async () => {
    answer(["a.b"]);

    expect(await add("@me/dots")).toBe("exit 0");

    expect(installs()).toEqual([["@me/dots"], ["@me/sound@^1.0.0"]]);
    expect(await config()).toContain("dots({ modules: { a: false } })");
  });

  it("another kit of the game misses the same package: takes the range of this kit", async () => {
    const film = 'import film from "@me/film/module";\nexport default { modules: [film()] };\n';
    await fs.writeFile(path.join(game, "gwen.config.ts"), film);
    await install(["@me/film"]);

    await add(KIT, "--yes");

    expect(installs().flat()).toContain("@me/camera@^1.0.0");
  });

  describe("the config has an error", () => {
    beforeEach(() => fs.writeFile(path.join(game, "gwen.config.ts"), `${CONFIG}nope();\n`));

    it("adds a kit with no optional package, and says the error once", async () => {
      expect(await add("@me/pad")).toBe("exit 0");

      expect(said.match(/nope is not defined/g)).toHaveLength(1);
      expect(await config()).toContain("pad()");
    });

    it.each([{ more: [] }, { more: ["--yes"] }, { more: ["--without", "camera"] }])(
      "stops for a kit with optional packages, with $more",
      async ({ more }) => {
        expect(await add(KIT, ...more)).toBe("exit 1");

        expect(said).toContain(`The optional packages of ${KIT} are not read: `);
        expect(said).toContain(`Installed: ${KIT}, @me/pad. The config is unchanged.`);
        expect(await config()).toBe(`${CONFIG}nope();\n`);
      },
    );
  });

  it.each([
    { what: "names the kit", text: `// soon: "${KIT}"\n${CONFIG}` },
    {
      what: "has a list with the kit",
      text: `import platformer from "${KIT}/module";\nexport default {\n  // modules: [platformer()],\n  modules: [],\n};\n`,
    },
  ])("a comment of the config $what: writes the answers", async ({ text }) => {
    await fs.writeFile(path.join(game, "gwen.config.ts"), text);

    expect(await add(KIT, "--without", "camera")).toBe("exit 0");

    expect(await config()).toMatch(/^ +platformer\(\{ modules: \{ camera: false \} \}\),$/m);
  });

  it("another list of the config has the kit: shows the lines, so that no answer is lost", async () => {
    const whole = `import platformer from "${KIT}/module";\nexport const old = { modules: [platformer()] };\nexport default { modules: [] };\n`;
    await fs.writeFile(path.join(game, "gwen.config.ts"), whole);

    expect(await add(KIT, "--without", "camera")).toBe("exit 1");

    expect(said).toContain("platformer({ modules: { camera: false } })");
    expect(said).not.toContain("is in the config");
    expect(await config()).toBe(whole);
  });

  it("the module of a chosen slot is there and throws: stops, and says why", async () => {
    await install(["@me/camera"]);
    await fs.writeFile(
      path.join(game, "node_modules/@me/camera/module.js"),
      'throw new Error("no lens");',
    );

    expect(await add(KIT, "--yes")).toBe("exit 1");

    expect(said).toContain("These optional slots do not load:\n  camera: ");
    expect(await config()).toBe(CONFIG);
  });

  it("the module of a chosen slot throws: stops, and says why", async () => {
    vi.mocked(runInstall).mockImplementation(async (names) => {
      await install(names);
      if (!names.includes("@me/camera@^1.0.0")) return;
      const file = path.join(game, "node_modules/@me/camera/module.js");
      await fs.writeFile(file, 'throw new Error("no lens");');
    });

    expect(await add(KIT, "--yes")).toBe("exit 1");

    expect(said).toContain("These optional slots do not load:\n  camera: ");
    expect(said).toContain("no lens");
    expect(await config()).toBe(CONFIG);
  });

  it("the kit of a slot throws: --without for a slot in it says why", async () => {
    await install([KIT, "@me/pad"]);
    await fs.writeFile(
      path.join(game, "node_modules", KIT, "module.js"),
      'throw new Error("no kit");',
    );

    expect(await add("@me/world", "--without", "my-kit.camera")).toBe("exit 1");

    expect(said).toContain("no kit");
    expect(said).not.toContain("is not an optional slot");
  });

  it("the kit does not load after the answer: stops, so that no answer is lost", async () => {
    vi.mocked(runInstall).mockImplementation(async (names) => {
      await install(names);
      if (!names.includes("@me/camera@^1.0.0")) return;
      const manifest = JSON.stringify({ name: KIT, version: "1.0.0", type: "module", exports: {} });
      await fs.writeFile(path.join(game, "node_modules", KIT, "package.json"), manifest);
    });
    answer(["camera", "sound"]);

    expect(await add()).toBe("exit 1");

    expect(said).toContain(`The optional packages of ${KIT} are not read`);
    expect(said).toContain("@me/camera, @me/sound. The config is unchanged.");
    expect(await config()).toBe(CONFIG);
  });

  it("stops when the install did not give what was chosen", async () => {
    vi.mocked(runInstall).mockImplementation(async (names) => {
      if (!names.includes("@me/camera@^1.0.0")) await install(names);
    });
    answer(["camera"]);

    expect(await add()).toBe("exit 1");

    expect(installs()).toHaveLength(3);
    expect(said).toContain("@me/camera is not installed");
    expect(await config()).toBe(CONFIG);
  });
});
