/** `gwen add <kit>` when the game does not have, or cannot have, all that the kit needs. */

import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  add,
  CONFIG,
  FOLDER,
  game,
  KIT,
  listed,
  npm,
  PAD_OUT_OF_RANGE,
  RANGE,
  read,
  start,
  startInWorkspace,
  top,
  useModules,
  versionOf,
  writeFolder,
} from "../kit-game.js";
import { isAbsent } from "../package-managers.js";
import { entry } from "../registry-fixture.js";

describe("gwen add of a kit that cannot be complete", { timeout: 60_000 }, () => {
  const removeModules = () => fs.rm(path.join(game, "node_modules"), { recursive: true });
  it.each([
    { where: "on the disk", prepare: () => start("npm", { "@me/holder": "1.0.0" }) },
    {
      where: "not on the disk",
      prepare: () => start("npm", { "@me/holder": "1.0.0", "@me/wide": ">=1.0.0" }),
      after: removeModules,
    },
    {
      where: "on the disk in a version that npm can change",
      prepare: () => start("npm", { "@me/holder": "1.0.0", "@me/wide": ">=1.0.0" }),
    },
    {
      where: "on the disk and in no registry",
      prepare: () => writeFolder().then(() => start("npm", FOLDER)),
    },
    {
      where: "not on the disk and in no registry",
      prepare: () => writeFolder().then(() => start("npm", FOLDER)),
      after: () => removeModules().then(() => fs.rm(path.join(game, "wide"), { recursive: true })),
    },
    { where: "in the workspace", prepare: () => startInWorkspace() },
    {
      where: "in the workspace alone, out of the range",
      prepare: () => startInWorkspace({ "@me/wide": "2.0.0" }),
    },
    {
      where: "in the workspace and in no registry",
      prepare: () => writeFolder().then(() => startInWorkspace(FOLDER)),
    },
  ])("npm fails for another reason, packages $where: blames none", async ({ prepare, after }) => {
    await prepare();
    await after?.();
    const manifest = await read("package.json");

    const { code, said } = await add("@me/lost", "--yes");

    expect(code).toBe(1);
    expect(said).toContain("Failed to install @me/lost: Command failed");
    expect(await read("package.json")).toBe(manifest);
    expect(await read("gwen.config.ts")).toBe(CONFIG);
  });

  it.each([
    { adds: "@me/pad", gone: "@me/pad" },
    { adds: "@me/pad", gone: "" },
    { adds: KIT, gone: "@me/pad" },
  ])(
    "npm: the root of the workspace lists it, node_modules/$gone is gone: $adds gives it back",
    async ({ adds, gone }) => {
      await startInWorkspace({ [KIT]: "1.0.0", "@me/pad": "~1.0.0" });
      const [manifest, root] = [await read("package.json"), await read("../package.json")];
      await fs.rm(path.join(top, "node_modules", gone), { recursive: true });

      const { code } = await add(adds);

      expect(await read("../node_modules/@me/pad/package.json")).toContain('"1.0.0"');
      expect(await read("package.json")).toBe(manifest);
      expect(await read("../package.json")).toBe(root);
      expect(code).toBe(0);
    },
  );

  it.each([
    {
      what: "a package of a kit",
      adds: "@me/duo",
      ofRoot: { "@me/duo": "1.0.0", "@me/pad": "~1.0.0" },
      gone: "@me/pad",
    },
    { what: "the provider of a module", adds: "@me/sound", gone: "@me/schema" },
    {
      what: "the provider of a kit that npm refuses",
      adds: "@me/world",
      own: PAD_OUT_OF_RANGE,
      gone: "@me/schema",
    },
  ])("npm: the root lists $what, another one is new", async ({ adds, ofRoot, own, gone }) => {
    const requires = { services: ["fixture:svc"] };
    await useModules([
      entry("sound", { npm: "@me/sound", requires }),
      entry("world", { npm: "@me/world", requires }),
      entry("schema", { npm: "@me/schema", provides: ["fixture:svc"] }),
    ]);
    await startInWorkspace({ "@me/schema": "~1.0.0", ...ofRoot }, own);
    const root = await read("../package.json");
    await fs.rm(path.join(top, "node_modules", gone), { recursive: true });

    const { code } = await add(adds, "--yes");

    expect(await read(`../node_modules/${gone}/package.json`)).toContain('"1.0.0"');
    expect(await listed()).not.toHaveProperty([gone]);
    expect(await read("../package.json")).toBe(root);
    expect(code).toBe(0);
  });

  it("a module that the root of the workspace lists is not installed again", async () => {
    await startInWorkspace();
    const manifest = await read("package.json");
    npm.requests.length = 0;

    const { code } = await add("@me/base");

    expect(npm.requests).toEqual([]);
    expect(await read("package.json")).toBe(manifest);
    expect(await read("gwen.config.ts")).toContain("base()");
    expect(code).toBe(0);
  });

  it("npm: a package in the peerDependencies of the game is out of the range: asks", async () => {
    await start("npm");
    const manifest = { type: "module", peerDependencies: PAD_OUT_OF_RANGE };
    await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));

    const { code, said } = await add(KIT);

    expect(said).toContain(`@me/pad is in version 2.0.0 (not installed), ${KIT} asks for ${RANGE}`);
    expect(code).toBe(1);
    expect(JSON.parse(await read("package.json"))).toEqual(manifest);
  });

  it("npm: the root of the workspace has a copy that fits, not the game: asks", async () => {
    await startInWorkspace({ "@me/pad": "^1.0.0" }, PAD_OUT_OF_RANGE);

    const { code, said } = await add(KIT);

    expect(said).toContain(`@me/pad is in version 2.0.0, ${KIT} asks for ${RANGE}`);
    expect(code).toBe(1);
    expect(await listed()).toEqual(PAD_OUT_OF_RANGE);
  });

  it("npm: a package that the game lists and does not have is out of the range: asks", async () => {
    await start("npm");
    const manifest = { type: "module", dependencies: { "@me/base": "1.0.0", "@me/pad": "^2.0.0" } };
    await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));

    const { code, said } = await add(KIT);

    expect(said).toContain(
      `@me/pad is in version ^2.0.0 (not installed), ${KIT} asks for ${RANGE}`,
    );
    expect(code).toBe(1);
    expect(await listed()).toEqual(manifest.dependencies);

    expect((await add(KIT, "--yes")).code).toBe(0);
    expect(await versionOf("@me/pad")).toBe("1.1.0");
  });

  it.each(["@me/pad@1.0.0", "@me/pad@latest"])(
    "%s: a name with a version is refused before the install",
    async (spec) => {
      await start("npm");

      const { code, said } = await add(spec);

      expect(code).toBe(1);
      expect(said).toContain("give the name alone, with no version.");
      expect(await listed()).toEqual({ "@me/base": "1.0.0" });
      expect(await read("gwen.config.ts")).toBe(CONFIG);
    },
  );

  it.skipIf(isAbsent("yarn"))(
    "a package fails to install: says that the kit is there",
    async () => {
      await start("yarn");

      const { code, said } = await add("@me/stuck");

      expect(code).toBe(1);
      expect(said).toContain("Failed to install @me/gone@^1.0.0");
      expect(said).toContain("Installed: @me/stuck. The config is unchanged.");
      expect(await listed()).toHaveProperty(["@me/stuck"]);
      expect(await read("gwen.config.ts")).toBe(CONFIG);
    },
  );
});
