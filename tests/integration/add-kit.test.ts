/** `gwen add <kit>` installs what the kit needs, in a game of each package manager. */

import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  add,
  CONFIG,
  game,
  KIT,
  listed,
  MANAGERS,
  npm,
  PAD_OUT_OF_RANGE,
  RANGE,
  read,
  start,
  versionOf,
} from "../kit-game.js";
import { isAbsent } from "../package-managers.js";

for (const manager of MANAGERS) {
  describe.skipIf(isAbsent(manager))(
    `gwen add of a kit, with ${manager}`,
    { timeout: 60_000 },
    () => {
      it("installs the packages it needs in its ranges, writes only the kit, and once", async () => {
        await start(manager);

        const { code, said } = await add(KIT);

        expect(await listed()).toEqual({
          "@me/base": "1.0.0",
          "@me/pad": expect.any(String),
          [KIT]: "^1.0.0",
        });
        expect(await versionOf("@me/pad")).toBe("1.1.0");
        const config = await read("gwen.config.ts");
        expect(config).toMatch(/import platformer from ['"]@me\/platformer\/module['"]/);
        expect(config).not.toContain("pad");
        const command = manager === "npm" ? "npm install" : `${manager} add`;
        expect(said).toContain(`works without @me/sound. To add it: ${command} "@me/sound@^1.0.0"`);
        expect(code).toBe(0);

        const manifest = await read("package.json");
        npm.requests.length = 0;
        const again = await add(KIT);

        expect(again.code).toBe(0);
        expect(npm.requests).toEqual([]);
        expect(await read("package.json")).toBe(manifest);
        expect(await read("gwen.config.ts")).toBe(config);
      });

      it.each<{ adds: string; own: Record<string, string>; gone: string }>([
        { adds: KIT, own: { [KIT]: "1.0.0", "@me/pad": "~1.0.0" }, gone: "@me/pad" },
        { adds: "@me/pad", own: { "@me/pad": "~1.0.0" }, gone: "@me/pad" },
        { adds: KIT, own: { [KIT]: "latest", "@me/pad": "~1.0.0" }, gone: KIT },
      ])("$gone is listed and its folder is gone: $adds gives it back", async (each) => {
        await start(manager, each.own);
        await fs.rm(path.join(game, "node_modules", each.gone), { recursive: true });

        const { code } = await add(each.adds);

        expect(await versionOf(each.gone)).toBe("1.0.0");
        expect(await listed()).toEqual({ "@me/base": "1.0.0", ...each.own });
        expect(code).toBe(0);
      });

      const pad = { "@me/pad": "~1.0.0" };
      it.each([
        { adds: "@me/pad", where: "only the peerDependencies list it", more: {} },
        { adds: KIT, where: "only the peerDependencies list it", more: {} },
        { adds: KIT, where: "the devDependencies list it too", more: { devDependencies: pad } },
      ])("$where: $adds installs it", async ({ adds, more }) => {
        await start(manager, { [KIT]: "1.0.0", ...pad });
        const dependencies = { "@me/base": "1.0.0", [KIT]: "1.0.0" };
        const own = { type: "module", private: true, dependencies, peerDependencies: pad, ...more };
        await fs.writeFile(path.join(game, "package.json"), JSON.stringify(own));
        await fs.rm(path.join(game, "node_modules/@me/pad"), { recursive: true });

        const { code } = await add(adds);

        expect(await versionOf("@me/pad")).toBe("1.0.0");
        // yarn does not install the packages that only the peerDependencies list.
        const isAdded = manager === "yarn" && !("devDependencies" in more);
        expect(JSON.parse(await read("package.json"))).toEqual(
          isAdded ? { ...own, devDependencies: pad } : own,
        );
        expect(code).toBe(0);
      });

      it("a listed package has a broken package.json: adds the kit", async () => {
        await start(manager, { "@me/schema": "1.0.0" });
        const broken = path.join(game, "node_modules/@me/schema/package.json");
        await fs.rm(broken); // pnpm shares the file with its store.
        await fs.writeFile(broken, "{");

        const { code } = await add(KIT);

        expect(await read("gwen.config.ts")).toContain("platformer()");
        expect(code).toBe(0);
      });

      it("a version that the author changed: the warning blames only the manager", async () => {
        await start(manager, { "@me/wide": "1.0.0" });
        const manifest = await read("package.json");
        const changed = manifest.replace('"@me/wide":"1.0.0"', '"@me/wide":"2.0.0"');
        await fs.writeFile(path.join(game, "package.json"), changed);

        const { code, said } = await add(KIT);

        expect(await versionOf("@me/wide")).toBe("2.0.0");
        expect(said).toContain(
          `${manager} changed @me/wide, which gwen add did not ask for: it was 1.0.0`,
        );
        expect(code).toBe(0);
      });

      it("changes a version of the game only with --yes", async () => {
        await start(manager, PAD_OUT_OF_RANGE);

        const { code, said } = await add(KIT);

        expect(code).toBe(1);
        expect(said).toContain(`@me/pad is in version 2.0.0, ${KIT} asks for ${RANGE}`);
        expect(said).toContain(`gwen add ${KIT} --yes`);
        expect(await versionOf("@me/pad")).toBe("2.0.0");
        expect(await listed()).toMatchObject(PAD_OUT_OF_RANGE);
        expect(await read("gwen.config.ts")).toBe(CONFIG);

        const accepted = await add(KIT, "--yes");

        expect(accepted.code).toBe(0);
        expect(await versionOf("@me/pad")).toBe("1.1.0");
        expect(await read("gwen.config.ts")).toContain("platformer()");
        expect(accepted.said).toMatch(/Installing .*@me\/pad@>=1\.0\.0 <2\.0\.0 …/);
        // npm refused the kit the first time, so it installs the two now.
        expect(accepted.said.includes(`Installing ${KIT}`)).toBe(manager === "npm");
      });

      it("a package of a package is out of its range: asks at each run", async () => {
        await start(manager, PAD_OUT_OF_RANGE);

        for (const _run of [1, 2]) {
          const { code, said } = await add("@me/adventure");
          expect(code).toBe(1);
          expect(said).toContain("@me/pad is in version 2.0.0, @me/world");
          expect(await read("gwen.config.ts")).toBe(CONFIG);
        }
        expect((await add("@me/adventure", "--yes")).code).toBe(0);

        expect(await versionOf("@me/pad")).toBe("1.1.0");
        expect(await listed()).toHaveProperty(["@me/world"]);
      });
    },
  );
}
