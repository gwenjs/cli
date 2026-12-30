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
      how: "the config calls the kit in a case that is not this one",
      text: `${IMPORT}const isDev = false;\nexport default { modules: isDev ? [platformer()] : [] };\n`,
    },
    {
      how: "the config calls the kit for another list",
      text: `${IMPORT}export const later = [platformer()];\nexport default { modules: [] };\n`,
    },
  ])("$how: stops, shows the lines, and the config does not change", async ({ text }) => {
    await start(text);

    expect(await add(KIT, "--yes")).toBe("exit 1");

    expect(said).not.toContain("registered.");
    expect(said).toContain(`Failed to register ${KIT} in config`);
    expect(said).toContain("  modules: [platformer(), …]");
    expect(await config()).toBe(text);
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
  });
});
