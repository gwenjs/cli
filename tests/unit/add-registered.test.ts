/**
 * `gwen add` says "registered" only for a module that the config of the game has.
 *
 * Real: the kits, the writer and the reader of gwen. Stood in for: the package manager and the terminal.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { moduleValueName } from "@gwenjs/kit/module";
import { resolveGwenConfig } from "@gwenjs/app/resolve";
import { describe, expect, it, vi } from "vitest";
import { add, config, game, install, said } from "../optional-game.js";
import { KIT } from "../optional-kits.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

vi.mock("../../src/utils/package-manager.js", async (load) => ({
  ...(await load<typeof import("../../src/utils/package-manager.js")>()),
  runInstall: vi.fn(),
}));

const IMPORT = `import platformer from "${KIT}/module";\n`;
const start = (text: string) => fs.writeFile(path.join(game, "gwen.config.ts"), text);
/** The modules of the game, as a build reads them. */
const listed = async () => {
  const { modules = [] } = await resolveGwenConfig(game, { fresh: true });
  return modules.map(moduleValueName);
};

describe("gwen add says registered only when the config has the module", () => {
  it.each([
    {
      how: "a comment names the kit",
      text: `// soon: "${KIT}"\nexport default { modules: [] };\n`,
    },
    {
      how: "a comment has a list with the kit",
      text: `${IMPORT}export default {\n  // modules: [platformer()],\n  modules: [],\n};\n`,
    },
    {
      how: "a comment has another list",
      text: "export default {\n  // modules: [old()],\n  modules: [],\n};\n",
    },
    {
      how: "another object has a list with the name of the kit",
      text: `export const old = { modules: ["${KIT}"] };\nexport default { modules: [] };\n`,
    },
    {
      how: "the kit is imported, and nothing uses it",
      text: `${IMPORT}export default { modules: [] };\n`,
    },
    {
      how: "a comment after the imports has an import",
      text: 'import "node:path";\n/*\nimport old from "old";\n*/\nexport default { modules: [] };\n',
    },
    {
      how: "the list is in a constant",
      text: "const modules = [];\nexport default { modules };\n",
    },
    {
      how: "the list drops what is false",
      text: "export default { modules: [false].filter(Boolean) };\n",
    },
  ])("$how: writes it", async ({ text }) => {
    await start(text);

    expect(await add(KIT, "--yes")).toBe("exit 0");

    expect(await listed()).toEqual([KIT]);
    expect(
      (await config()).match(/^import platformer from .@me\/platformer\/module.;?$/gm),
    ).toHaveLength(1);
    expect(said).toContain(`${KIT} installed and registered`);
  });

  it.each([
    {
      how: "the config drops the kit that it calls",
      text: `${IMPORT}export default { modules: [platformer()].filter(() => false) };\n`,
    },
    {
      how: "the config takes the kit out of its constant",
      text: `${IMPORT}import base from "@me/base/module";\nconst modules = [platformer(), base()];\nmodules.shift();\nexport default { modules };\n`,
    },
    {
      how: "the config drops what is written",
      text: "export default { modules: [].filter(() => false) };\n",
    },
    {
      how: "the config calls the kit in a case that is not this one",
      text: `${IMPORT}const isDev = false;\nexport default { modules: isDev ? [platformer()] : [] };\n`,
    },
    {
      how: "the config calls the kit for another list",
      text: `${IMPORT}export const later = [platformer()];\nexport default { modules: [] };\n`,
    },
  ])("$how: stops, shows the lines, and the config does not change", async ({ text }) => {
    await install(["@me/base"]);
    await start(text);

    expect(await add(KIT, "--yes")).toBe("exit 1");

    expect(said).not.toContain("registered.");
    expect(said).toContain(`Failed to register ${KIT} in config`);
    expect(said).toContain("  modules: [platformer(), …]");
    expect(await config()).toBe(text);
  });

  describe("and the write breaks the config", () => {
    const EMPTY = "export default { modules: [] };\n";
    /** The kit is there, with this code after its own. */
    const withKit = async (change: (code: string) => string) => {
      await install([KIT, "@me/pad", "@me/camera", "@me/sound"]);
      const file = path.join(game, "node_modules", KIT, "module.js");
      await fs.writeFile(file, change(await fs.readFile(file, "utf8")));
    };
    const asFunction = (body: string) => (code: string) =>
      `${code.replace("export default", "const own =")}\nexport default (options) => { ${body} };\n`;

    it("the call of the kit throws: stops, says why, and the config does not change", async () => {
      await withKit(asFunction('if (!options) throw new Error("no level"); return own(options);'));
      await start(EMPTY);

      expect(await add(KIT, "--yes")).toBe("exit 1");

      expect(said).not.toContain("registered.");
      expect(said).toContain("The config does not load with it: ");
      expect(said).toContain("no level");
      expect(said).toContain("  modules: [platformer(), …]");
      expect(await config()).toBe(EMPTY);
    });

    it("the old text cannot come back: says that the config is changed, where, and why", async () => {
      await withKit(asFunction('throw new Error("no level");'));
      await start(EMPTY);
      const { rename } = fs;
      vi.spyOn(fs, "rename")
        .mockImplementationOnce(rename)
        .mockRejectedValue(new Error("the disk is full"));

      expect(await add(KIT, "--yes")).toBe("exit 1");

      expect(await config()).toContain("platformer(),");
      expect(said).not.toContain("The config is unchanged");
      expect(said).not.toContain("Write these lines");
      expect(said).toContain("no level");
      expect(said).toContain(
        `${path.join(game, "gwen.config.ts")} is changed, and its old text could not be put back: the disk is full`,
      );
      expect(said).toMatch(
        /Take these lines out of it:\n\n.*platformer\/module";\n\n {2}modules: \[platformer/,
      );
    });

    it("nothing can be written: says that the config is unchanged", async () => {
      await withKit((code) => code);
      await start(EMPTY);
      vi.spyOn(fs, "rename").mockRejectedValue(new Error("the disk is full"));

      expect(await add(KIT, "--yes")).toBe("exit 1");

      expect(await config()).toBe(EMPTY);
      expect(said).toContain("in config: the disk is full\nInstalled: ");
      expect(said).toContain("The config is unchanged.\nWrite these lines");
    });

    it("the config had an error before: writes the kit, as the error is not of the kit", async () => {
      await withKit((code) => code);
      await start(`${EMPTY}throw new Error("boom");\n`);

      expect(await add(KIT, "--yes")).toBe("exit 0");

      expect(said).toContain("boom");
      expect(said).toContain(
        "written in the config, which does not load: the game is not checked.",
      );
      expect(said).not.toContain("registered.");
      expect(await config()).toContain("platformer(),");
    });

    /** The module of the kit has another name than its package. */
    const named = (code: string) => code.replace(`name: "${KIT}"`, 'name: "level"');

    it.each([
      { list: "[]", in: "its list" },
      { list: "[].filter(Boolean)", in: "a list that can change" },
    ])(
      "the kit gives a function that calls its module: writes it in $in, once",
      async ({ list }) => {
        await withKit((code) => asFunction("return own(options);")(named(code)));
        await start(`export default { modules: ${list} };\n`);

        expect(await add(KIT, "--yes")).toBe("exit 0");
        const written = await config();
        expect(await listed()).toEqual(["level"]);
        expect(await add(KIT, "--yes")).toBe("exit 0");

        expect(await config()).toBe(written);
      },
    );

    it.each([
      { how: "types in its exports", exports: { import: { default: "./module.js" } } },
      { how: "the exports of Node alone", exports: { node: "./module.js" } },
    ])("the kit has $how: writes it, once", async ({ exports }) => {
      await withKit(named);
      const file = path.join(game, "node_modules", KIT, "package.json");
      const manifest = JSON.parse(await fs.readFile(file, "utf8"));
      await fs.writeFile(file, JSON.stringify({ ...manifest, exports: { "./module": exports } }));
      await start("export default { modules: [].filter(Boolean) };\n");

      expect(await add(KIT, "--yes")).toBe("exit 0");
      const written = await config();
      expect(await listed()).toEqual(["level"]);
      expect(await add(KIT, "--yes")).toBe("exit 0");

      expect(await config()).toBe(written);
    });

    it("that function needs options, and has the name of the kit: finds it in a list that can change", async () => {
      await withKit(asFunction("return own(options.level);"));
      const text = `${IMPORT}export default { modules: [platformer({ level: {} })].filter(Boolean) };\n`;
      await start(text);

      expect(await add(KIT, "--yes")).toBe("exit 0");

      expect(await config()).toBe(text);
    });

    it("that function needs options, and the code empties the list: stops", async () => {
      await withKit(asFunction("return own(options.level);"));
      const text = `${IMPORT}const modules = [platformer({ level: {} })];\nmodules.length = 0;\nexport default { modules };\n`;
      await start(text);

      expect(await add(KIT, "--yes")).toBe("exit 1");

      expect(await config()).toBe(text);
    });

    it.each([
      { how: "in its list", list: "platformer({ level: {} })]", code: 0 },
      { how: "after a list that is empty", list: "...[], platformer({ level: {} })]", code: 0 },
      {
        how: "and drops it",
        list: "platformer({ level: {} }), base()].filter((each) => each.module.meta.name !== 'level')",
        code: 1,
      },
    ])("that function needs options, and the config calls it $how: exit $code", async (row) => {
      await install(["@me/base"]);
      await withKit((code) => asFunction("return own(options.level);")(named(code)));
      const text = `${IMPORT}import base from "@me/base/module";\nexport default { modules: [${row.list} };\n`;
      await start(text);

      expect(await add(KIT, "--yes")).toBe(`exit ${row.code}`);

      expect(await config()).toBe(text);
    });
  });

  describe("and a provider", () => {
    const addWithProvider = async (text: string) => {
      const registry = await useRegistry({
        modules: [
          entry("platformer", { npm: KIT, requires: { services: ["fixture:svc"] } }),
          entry("base", { npm: "@me/base", provides: ["fixture:svc"] }),
        ],
      });
      await start(text);
      return add(KIT, "--yes").finally(() => releaseRegistry(registry));
    };

    it.each([
      { how: "names it", text: '// soon: "@me/base"\nexport default { modules: [] };\n' },
      {
        how: "has a list with it",
        text: 'import base from "@me/base/module";\nexport default {\n  // modules: [base()],\n  modules: [],\n};\n',
      },
    ])("a comment $how: writes both", async ({ text }) => {
      expect(await addWithProvider(text)).toBe("exit 0");

      expect(await listed()).toEqual(["@me/base", KIT]);
    });

    it("a list that is spread has it: writes the kit alone", async () => {
      const text =
        'import base from "@me/base/module";\nconst kits = [base()];\nexport default { modules: [...kits] };\n';
      await install(["@me/base"]);

      expect(await addWithProvider(text)).toBe("exit 0");

      expect(await listed()).toEqual([KIT, "@me/base"]);
      expect(await config()).toContain("modules: [platformer(), ...kits]");
    });

    it("the config drops it alone: stops, and the lines have both, as nothing stays written", async () => {
      const text = `export default { modules: [].filter((each) => each.module.meta.name === "${KIT}") };\n`;

      expect(await addWithProvider(text)).toBe("exit 1");

      expect(said).toContain("The code of the config removes @me/base\n");
      expect(said).toContain("  modules: [base(), platformer(), …]");
      expect(await config()).toBe(text);
    });

    it("the config drops it: stops, names it alone, and the config does not change", async () => {
      const text = `${IMPORT}export default { modules: [platformer()].filter((each) => each.module.meta.name === "${KIT}") };\n`;

      expect(await addWithProvider(text)).toBe("exit 1");

      expect(said).toContain("Failed to register @me/base in config");
      expect(said).toContain("  modules: [base(), …]");
      expect(await config()).toBe(text);
    });
  });
});
