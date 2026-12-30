/** `gwen add <kit>` in a game whose author chose a copy of a package, out of the range of the kit. */

import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { packageDir } from "../../src/core/brought-module.js";
import {
  add,
  CONFIG,
  game,
  KIT,
  listed,
  MANAGERS,
  npm,
  PAD_OUT_OF_RANGE,
  plugin,
  RANGE,
  read,
  start,
  startInWorkspace,
  type Manager,
  versionOf,
} from "../kit-game.js";
import { writePackage, writeYarn4 } from "../npm-registry.js";
import { isAbsent } from "../package-managers.js";

/** The ways of an author to name a copy, and what each package manager does with it for a kit. */
const CHOICES: {
  copy: string;
  own: string;
  version: string;
  more?: Record<string, unknown>;
  kept: readonly Manager[];
  changed?: readonly Manager[];
}[] = [
  { copy: "a folder", own: "file:./pad", version: "2.5.0", kept: ["pnpm", "yarn", "bun"] },
  { copy: "a link", own: "link:./pad", version: "2.5.0", kept: ["yarn"], changed: ["pnpm"] },
  {
    copy: "a package of the workspace",
    own: "workspace:*",
    version: "2.5.0",
    more: { workspaces: ["pad"] },
    kept: ["pnpm", "bun"], // yarn refuses to add a package to the root of a workspace.
  },
  {
    copy: "a tag",
    own: "integration",
    version: "2.0.0",
    kept: ["pnpm", "yarn", "bun"],
    changed: ["npm"],
  },
  {
    copy: "an override",
    own: "2.0.0",
    version: "2.0.0",
    more: {
      overrides: PAD_OUT_OF_RANGE,
      resolutions: PAD_OUT_OF_RANGE,
      pnpm: { overrides: PAD_OUT_OF_RANGE },
    },
    kept: MANAGERS,
  },
];
const cases = (managers: "kept" | "changed") =>
  CHOICES.flatMap(({ own, ...choice }) =>
    (choice[managers] ?? []).map((manager) => ({ ...choice, manager, own: { "@me/pad": own } })),
  ).filter(({ manager }) => !isAbsent(manager));

describe(
  "gwen add of a kit, and the game chose a copy out of the range",
  { timeout: 60_000 },
  () => {
    const writePad = () => writePackage(path.join(game, "pad"), plugin("@me/pad", "2.5.0"));

    it.each(cases("kept"))("$copy, with $manager: keeps it and says it", async (each) => {
      await writePad();
      await start(each.manager, each.own, each.more);

      for (const args of [[], ["--yes"]]) {
        const { code, said } = await add(KIT, ...args);

        expect(said).toContain(
          `[info] @me/pad is in version ${each.version}, ${KIT} asks for ${RANGE}. The game chose this copy`,
        );
        expect(said).not.toContain("has to change");
        expect(code).toBe(0);
        expect(await versionOf("@me/pad")).toBe(each.version);
        expect(await listed()).toMatchObject(each.own);
        expect(await read("gwen.config.ts")).toContain("platformer()");
      }
    });

    it.each(cases("kept").filter(({ copy }) => copy === "a tag"))(
      "$copy that is not on the disk, with $manager: installs it as the game lists it",
      async ({ manager, own }) => {
        await start(manager, { [KIT]: "1.0.0", "@me/pad": "1.0.0" });
        const manifest = await read("package.json");
        await fs.writeFile(
          path.join(game, "package.json"),
          manifest.replace('"@me/pad":"1.0.0"', '"@me/pad":"integration"'),
        );
        await fs.rm(path.join(game, "node_modules/@me/pad"), { recursive: true });

        vi.stubEnv("CI", "true"); // pnpm then keeps its lock file by default, and refuses a new package.
        const { code, said } = await add(KIT);

        expect(await listed()).toMatchObject(own);
        expect(await versionOf("@me/pad")).toBe("2.0.0");
        expect(said).toContain("The game chose this copy");
        expect(code).toBe(0);
      },
    );

    it.skipIf(isAbsent("yarn"))(
      "a tag that is not on the disk, with a yarn 4 of the game",
      async () => {
        vi.stubEnv("YARN_ENABLE_IMMUTABLE_INSTALLS", "false");
        await writeYarn4(game, npm.url);
        await start("yarn", { [KIT]: "1.0.0", "@me/pad": "1.0.0" });
        vi.stubEnv("YARN_ENABLE_IMMUTABLE_INSTALLS", undefined);
        const own = { "@me/base": "1.0.0", [KIT]: "1.0.0", "@me/pad": "integration" };
        const manifest = JSON.stringify({
          ...JSON.parse(await read("package.json")),
          dependencies: own,
        });
        await fs.writeFile(path.join(game, "package.json"), manifest);
        await fs.rm(path.join(game, "node_modules/@me/pad"), { recursive: true });

        vi.stubEnv("CI", "true"); // yarn then keeps its lock file, and refuses a new package.
        const { code } = await add(KIT);

        expect(await read("yarn.lock")).toContain("@me/pad@npm:integration"); // As yarn 4 writes it.
        expect(await versionOf("@me/pad")).toBe("2.0.0");
        expect(await listed()).toEqual(own);
        expect(code).toBe(0);
      },
    );

    const inWorkspace = {
      copy: "a package of the workspace",
      manager: "npm",
      version: "2.5.0",
    } as const;
    it.each([...cases("changed"), { ...inWorkspace, own: { "@me/pad": "*" } }])(
      "$copy, that $manager changes: warns, and adds the kit",
      async ({ copy, manager, own, version }) => {
        if (copy === inWorkspace.copy) await startInWorkspace({}, own, ["game", "game/pad"]);
        else {
          await writePad();
          await start(manager, own);
        }
        const before = await packageDir("@me/pad", game);

        const { code, said } = await add(KIT);

        const after = await packageDir("@me/pad", game);
        expect(said).toContain(
          `[warn] [GWEN:add] ${manager} changed @me/pad, which gwen add did not ask for: ` +
            `it was ${version} in ${before}, it is 1.1.0 in ${after}.`,
        );
        expect(await listed()).toMatchObject(own);
        expect(await read("gwen.config.ts")).toContain("platformer()");
        expect(code).toBe(0);
      },
    );

    it.each(MANAGERS.filter((manager) => !isAbsent(manager)))(
      "with %s: no warning for a version that the author accepts to change",
      async (manager) => {
        await start(manager, PAD_OUT_OF_RANGE);

        const { code, said } = await add(KIT, "--yes");

        expect(code).toBe(0);
        expect(await versionOf("@me/pad")).toBe("1.1.0");
        expect(said).not.toContain("did not ask for");
      },
    );

    it("a folder and a version, with npm, that refuses the kit: does not advise --yes", async () => {
      await writePad();
      await start("npm", { "@me/pad": "file:./pad", "@me/wide": "2.0.0" });

      const { code, said } = await add("@me/duo");

      expect(said).toContain("The game chose this copy");
      expect(said).toContain("Failed to install @me/duo");
      expect(said).not.toContain("--yes");
      expect(code).toBe(1);
      expect(await read("gwen.config.ts")).toBe(CONFIG);
    });

    it("npm refuses a kit that the game lists: reads the ranges of the version that it lists", async () => {
      await start("npm", { "@me/moved": "1.0.0", "@me/wide": "1.0.0" });
      const manifest = await read("package.json");
      const changed = manifest.replace('"@me/wide":"1.0.0"', '"@me/wide":"2.0.0"');
      await fs.writeFile(path.join(game, "package.json"), changed);
      await fs.rm(path.join(game, "node_modules"), { recursive: true });
      await fs.rm(path.join(game, "package-lock.json")); // With it, npm only warns.

      const { said } = await add("@me/moved");
      const { code } = await add("@me/moved", "--yes");

      expect(said).toContain("@me/wide is in version 2.0.0 (not installed), @me/moved@1.0.0 asks");
      expect(await versionOf("@me/wide")).toBe("1.0.0");
      expect(await versionOf("@me/moved")).toBe("1.0.0");
      expect(code).toBe(0);
    });

    it("a tag and a version, with npm, that refuses the kit: --yes changes the version", async () => {
      await start("npm", { "@me/pad": "integration", "@me/wide": "2.0.0" });

      const { said } = await add("@me/duo");
      const { code } = await add("@me/duo", "--yes");

      expect(said).toContain("@me/wide is in version 2.0.0, @me/duo asks for ^1.0.0");
      expect(said).toContain('"gwen add @me/duo --yes"');
      expect(said).not.toContain("The game chose this copy"); // npm changes a tag.
      expect(await versionOf("@me/wide")).toBe("1.0.0");
      expect(await listed()).toMatchObject({ "@me/pad": "integration" });
      expect(code).toBe(0);
    });

    it.each([[], ["--yes"]])(
      "a folder, with npm, that refuses the kit: says why (%s)",
      async (...args) => {
        await writePad();
        await start("npm", { "@me/pad": "file:./pad" });
        const manifest = await read("package.json");

        const { code, said } = await add(KIT, ...args);

        expect(said).toContain(
          `@me/pad is in version 2.5.0, ${KIT} asks for ${RANGE}. The game chose`,
        );
        expect(said).toContain(`Failed to install ${KIT}`);
        expect(said).not.toContain("has to change");
        expect(code).toBe(1);
        expect(await read("package.json")).toBe(manifest);
        expect(await read("gwen.config.ts")).toBe(CONFIG);
      },
    );
  },
);
