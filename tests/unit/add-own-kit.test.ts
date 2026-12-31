/**
 * `gwen add` in the repository of a kit: this kit is the one of the game, and nothing installs it.
 *
 * Real: the kits and the reader of gwen. Stood in for: the package manager and the terminal
 * (`tests/integration/add-optional.test.ts` runs the real command).
 */

import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writePackage } from "../npm-registry.js";
import { add, CONFIG, config, game, install, installs, said } from "../optional-game.js";
import { KIT, optionalPackages } from "../optional-kits.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

vi.mock("../../src/utils/package-manager.js", async (load) => ({
  ...(await load<typeof import("../../src/utils/package-manager.js")>()),
  runInstall: vi.fn(),
}));

/** Makes the game the repository of the kit, which has `names` installed. */
async function own(names: string[]): Promise<void> {
  const kit = optionalPackages.find(({ name }) => name === KIT);
  if (kit === undefined) throw new Error(`no ${KIT}`);
  await install(names);
  const dependencies = Object.fromEntries(names.map((name) => [name, "^1.0.0"]));
  await writePackage(game, { ...kit, manifest: { ...kit.manifest, dependencies } });
}

describe("gwen add in the repository of the kit", () => {
  let registry = "";
  beforeEach(async () => {
    const requires = { services: ["fixture:svc"] };
    registry = await useRegistry({
      modules: [
        entry("base", { npm: "@me/base", requires }),
        entry("platformer", { npm: KIT, provides: ["fixture:svc"] }),
      ],
    });
  });
  afterEach(() => releaseRegistry(registry));

  it("the kit throws: stops with its error, and the config stays", async () => {
    await own(["@me/pad", "@me/camera", "@me/sound"]);
    const file = path.join(game, "module.js");
    const code = await fs.readFile(file, "utf8");
    const throwing = code.replace(
      "modules: () => (",
      'modules: () => { throw new Error("boom") }, x: (',
    );
    await fs.writeFile(file, throwing);

    expect(await add(KIT, "--yes")).toBe("exit 1");

    expect(said).toContain(`The optional packages of ${KIT} are not read: `);
    expect(said).toContain("boom");
    expect(said).not.toContain("install first");
    expect(await config()).toBe(CONFIG);
  });

  it("a package that the kit always needs is not there: says to install it first", async () => {
    await own(["@me/camera", "@me/sound"]);

    expect(await add(KIT, "--yes")).toBe("exit 1");

    expect(said).toContain("Cannot find module '@me/pad/module'");
    expect(said).toContain("install first what it always needs");
    expect(said).not.toContain("Require stack");
    expect(said).not.toContain("Write these lines");
    expect(await config()).toBe(CONFIG);
  });

  it("the config does not load: writes the kit in it, and says it, as for a kit that is installed", async () => {
    await own(["@me/pad"]);
    await fs.writeFile(path.join(game, "gwen.config.ts"), `import "./gone.js";\n${CONFIG}`);

    expect(await add(KIT, "--yes")).toBe("exit 0");

    expect(said).toContain("written in the config, which does not load");
    expect(said).toContain(`the optional packages of ${KIT} are not read. Repair the config`);
    expect(await config()).toMatch(/import platformer from .@me.platformer.module./);
  });

  it("the kit gives a service to the module: writes both, and installs only the module", async () => {
    await own(["@me/pad", "@me/camera", "@me/sound"]);

    expect(await add("@me/base", "--yes")).toBe("exit 0");

    expect(installs()).toEqual([["@me/base"]]);
    expect(await config()).toMatch(/import platformer from .@me.platformer.module./);
    expect(await config()).toContain("'@me/base/module'");
  });

  it("a game that has the name of the kit, and no exports, is not its repository: installs the kit", async () => {
    const manifest = JSON.stringify({ name: KIT, type: "module", dependencies: {} });
    await fs.writeFile(path.join(game, "package.json"), manifest);

    expect(await add(KIT, "--yes")).toBe("exit 0");

    expect(installs()[0]).toEqual([KIT]);
  });
});
