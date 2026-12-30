/**
 * `gwen add` of a kit that `gwen.config.ts` has already: its call is the text of the author.
 *
 * Real: the kits and the reader of gwen. Stood in for: the package manager and the terminal
 * (`tests/integration/add-optional.test.ts` runs the real command).
 */

import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { add, answer, config, game, install, installs, said } from "../optional-game.js";
import { KIT } from "../optional-kits.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

vi.mock("../../src/utils/package-manager.js", async (load) => ({
  ...(await load<typeof import("../../src/utils/package-manager.js")>()),
  runInstall: vi.fn(),
}));

describe("gwen add of a kit that the config has already", () => {
  const listing = (call: string, from = `${KIT}/module`) =>
    `import platformer from "${from}";\nexport default { modules: [${call}] };\n`;
  const start = async (text: string) => {
    await fs.writeFile(path.join(game, "gwen.config.ts"), text);
    await install([KIT, "@me/pad", "@me/camera"]);
  };

  it("asks only for what is missing", async () => {
    await start(listing("platformer()"));
    const prompt = answer(["sound"]);

    expect(await add()).toBe("exit 0");

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt.mock.lastCall?.[1]).toMatchObject({ initial: ["sound"] });
    expect(said).not.toMatch(/Registering|registered/);
    expect(installs()).toEqual([["@me/sound@^1.0.0"]]);
    expect(await config()).toBe(listing("platformer()"));
  });

  it.each([
    { what: "what is missing", more: [], answers: [[]], left: "sound", has: KIT },
    {
      what: "what is on",
      more: ["--without", "camera"],
      answers: [],
      left: "camera",
      has: `${KIT}, @me/sound`,
    },
  ])("leaves out $what: stops, and shows the options to write", async (row) => {
    await start(listing("platformer()"));
    answer(...row.answers);

    expect(await add(KIT, ...row.more)).toBe("exit 1");

    expect(said).toContain(
      `The config has ${KIT} already. Leave out ${row.left} there, and run it again.`,
    );
    expect(said).toContain(`Installed: ${row.has}. The config is unchanged.`);
    expect(said).not.toContain("registered");
    expect(said).toContain(`platformer({ modules: { ${row.left}: false } })`);
    expect(await config()).toBe(listing("platformer()"));
  });

  it("no terminal and no option: stops for what is missing, and names it alone", async () => {
    await start(listing("platformer()"));
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });

    expect(await add()).toBe("exit 1");

    expect(said).toContain("which ones to add:\n  sound (@me/sound)\n");
    expect(installs()).toEqual([]);
    expect(await config()).toBe(listing("platformer()"));
  });

  it("--without a slot that the config turns off: takes the others", async () => {
    const text = listing("platformer({ modules: { camera: false } })");
    await start(text);

    expect(await add(KIT, "--without", "camera")).toBe("exit 0");

    expect(installs()).toEqual([["@me/sound@^1.0.0"]]);
    expect(await config()).toBe(text);
  });

  it("leaves out a kit in it: its slots stay as they are", async () => {
    const text = 'import world from "@me/world/module";\nexport default { modules: [world()] };\n';
    await start(text);
    await install(["@me/world"]);

    expect(await add("@me/world", "--without", "my-kit")).toBe("exit 1");

    expect(installs()).toEqual([]);
    expect(said).toContain('world({ modules: { "my-kit": false } })');
  });

  describe("--without for a module that another kit brings", () => {
    const bringing = (name: string, call = `${name}()`) =>
      `import ${name} from "@me/${name}/module";\nexport default { modules: [${call}] };\n`;

    it.each([
      { name: "calm", options: '{ modules: { "my-kit": { modules: { sound: false } } } }' },
      { name: "diver", options: "{ modules: { kit: { modules: { sound: false } } } }" },
    ])("@me/$name: stops, and shows the options to write in its call", async (row) => {
      await start(bringing(row.name));
      await install([`@me/${row.name}`, "@me/sound"]);

      expect(await add(KIT, "--without", "sound")).toBe("exit 1");

      expect(said).toContain(`@me/${row.name} brings ${KIT}. Leave out sound there`);
      expect(said).toContain(`${row.name}(${row.options})`);
      expect(await config()).toBe(bringing(row.name));
    });

    it("the kit comes by a kit of that kit: names the one that the config has", async () => {
      await start(bringing("diamond", "diamond({ modules: { a: false } })"));
      await install(["@me/diamond", "@me/diver", "@me/sound"]);

      expect(await add(KIT, "--without", "sound")).toBe("exit 1");

      expect(said).toContain(`@me/diamond brings ${KIT}. Leave out sound there`);
      expect(said).toContain(
        "diamond({ modules: { b: { modules: { kit: { modules: { sound: false } } } } } })",
      );
    });

    it("the slot is off already: accepts it", async () => {
      await start(bringing("calm"));
      await install(["@me/calm", "@me/sound"]);

      expect(await add(KIT, "--without", "camera")).toBe("exit 0");

      expect(await config()).toBe(bringing("calm"));
    });

    it("a name that no slot has: stops, and shows the names", async () => {
      await start(bringing("calm"));
      await install(["@me/calm", "@me/sound"]);

      expect(await add(KIT, "--without", "lens")).toBe("exit 1");

      expect(said).toContain(`"lens" is not an optional slot of ${KIT}. They are:\n  camera`);
    });
  });

  describe("that needs a provider", () => {
    let registry: string;
    beforeEach(async () => {
      const requires = { services: ["fixture:svc"] };
      registry = await useRegistry({
        modules: [
          entry("platformer", { npm: KIT, requires }),
          entry("base", { npm: "@me/base", provides: ["fixture:svc"] }),
        ],
      });
      await start(listing("platformer()"));
    });
    afterEach(() => releaseRegistry(registry));

    /** The plugin of the module needs the service, or gives it: gwen checks it when the game loads. */
    const plug = async (name: string, contract: object) => {
      const file = path.join(game, "node_modules", name, "module.js");
      const setup = `setup(_, kit) { kit.addPlugin(${JSON.stringify({ src: name, ...contract })}); }`;
      await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("setup() {}", setup));
    };

    it("--yes: writes the provider before the kit, and the kit once", async () => {
      await install(["@me/base"]);
      await plug(KIT, { requires: { services: ["fixture:svc"] } });
      await plug("@me/base", { provides: ["fixture:svc"] });

      expect(await add(KIT, "--yes")).toBe("exit 0");

      expect((await config()).replace(/\s+/g, "")).toContain("modules:[base(),platformer()]");
      expect(said).not.toContain("does not load");
      expect(said).toContain("Registering @me/base in gwen.config.ts");
    });

    it("the provider cannot be written: names it, and not the kit", async () => {
      const text = `import platformer from "${KIT}/module";\nconst kits = () => [platformer()];\nexport default { modules: kits() };\n`;
      await fs.writeFile(path.join(game, "gwen.config.ts"), text);

      expect(await add(KIT, "--yes")).toBe("exit 1");

      expect(said).toContain("Failed to register @me/base in config");
      expect(said).toContain(`Installed: ${KIT}, @me/base, @me/sound.`);
    });

    it("a slot is left out: shows the call of the kit, and writes nothing yet", async () => {
      expect(await add(KIT, "--yes", "--without", "camera")).toBe("exit 1");

      expect(said).toContain("  platformer({ modules: { camera: false } })");
      expect(await config()).toBe(listing("platformer()"));
    });
  });

  describe("and that another package of the game asks for too", () => {
    const BOTH =
      'import world from "@me/world/module";\nimport platformer from "@me/platformer/module";\n' +
      "export default { modules: [world(), platformer()] };\n";

    it.each([
      { how: "beside it in the config", text: BOTH },
      { how: "in the package.json alone", text: listing("platformer()") },
    ])("$how: --yes installs what is missing", async ({ text }) => {
      await start(text);
      await install(["@me/world"]);

      expect(await add(KIT, "--yes")).toBe("exit 0");

      expect(installs()).toEqual([["@me/sound@^1.0.0"]]);
      expect(said).not.toContain("does not load");
    });

    it("the other one is added: says that the game does not load, and why", async () => {
      await start(BOTH);
      await install(["@me/world"]);

      expect(await add("@me/world", "--yes")).toBe("exit 0");

      expect(said).toContain("The game does not load yet: ");
      expect(said).toContain(`run "gwen add ${KIT}"`);
    });
  });

  it.each([
    {
      what: "lists the kit twice",
      text: listing("platformer(), platformer()"),
      says: "listed once",
    },
    { what: "has a wrong entry", text: listing("platformer(), 3"), says: "modules.1" },
    { what: "throws", text: `${listing("platformer()")}throw new Error("boom");\n`, says: "boom" },
  ])("the config $what: says it", async ({ text, says }) => {
    await start(text);
    await install(["@me/sound"]);

    expect(await add()).toBe("exit 0");

    expect(said).toContain("The game does not load yet");
    expect(said).not.toMatch(/Registering|registered/);
    expect(said).toContain(says);
    expect(await config()).toBe(text);
  });

  it("another file gives the call: shows the options, and no call to write", async () => {
    const code = `import platformer from "${KIT}/module";\nexport default platformer({ modules: { camera: false } });\n`;
    await fs.writeFile(path.join(game, "kit.js"), code);
    await start(listing("platformer", "./kit.js"));
    await install(["@me/sound"]);

    expect(await add(KIT, "--without", "sound")).toBe("exit 1");

    expect(said).toContain(`  { modules: { sound: false } }  // for ${KIT}`);
  });

  it.each([
    {
      how: "in a list that is spread",
      text: `const kits = [platformer()];\nexport default { modules: [...kits] };`,
    },
    { how: "in a constant", text: "const modules = [platformer()];\nexport default { modules };" },
  ])("$how: --yes installs what is missing, and the config does not change", async (row) => {
    const text = `import platformer from "${KIT}/module";\n${row.text}\n`;
    await start(text);

    expect(await add(KIT, "--yes")).toBe("exit 0");

    expect(installs()).toEqual([["@me/sound@^1.0.0"]]);
    expect(said).not.toContain("The config has an error");
    expect(await config()).toBe(text);
  });

  describe("and that holds a kit that comes by two ways", () => {
    const text =
      'import diamond from "@me/diamond/module";\nexport default { modules: [diamond()] };\n';
    beforeEach(async () => {
      await start(text);
      await install(["@me/diamond", "@me/diver", "@me/sound"]);
    });

    it("one way is left out: says that the next run can ask for more", async () => {
      expect(await add("@me/diamond", "--without", "a")).toBe("exit 1");

      expect(said).toContain("diamond({ modules: { a: false } })");
      expect(said).toContain("It can ask for more slots then.");
    });

    it("a name that shows once that way is off: is not unknown", async () => {
      expect(await add("@me/diamond", "--without", "a,b.kit.camera")).toBe("exit 1");

      expect(said).not.toContain("is not an optional slot");
      expect(said).toContain("diamond({ modules: { a: false } })");
    });

    it("a name that no slot has: stops", async () => {
      expect(await add("@me/diamond", "--without", "a,lens")).toBe("exit 1");

      expect(said).toContain('"lens" is not an optional slot of @me/diamond');
    });
  });

  it("from another file: does not list it twice", async () => {
    await fs.writeFile(path.join(game, "kit.js"), `export { default } from "${KIT}/module";\n`);
    await start(listing("platformer()", "./kit.js"));

    expect(await add(KIT, "--yes")).toBe("exit 0");

    expect(await config()).toBe(listing("platformer()", "./kit.js"));
  });

  it("a slot of a kit in it is missing: no word on an error of the config", async () => {
    const text = 'import world from "@me/world/module";\nexport default { modules: [world()] };\n';
    await start(text);
    await install(["@me/world"]);

    expect(await add("@me/world", "--yes")).toBe("exit 0");

    expect(said).not.toContain("The config has an error");
    expect(installs()).toEqual([["@me/sound@^1.0.0"]]);
    expect(await config()).toBe(text);
  });
});
