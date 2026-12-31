/**
 * `gwen add` of a kit with optional slots: the real command, with each real package manager and a
 * registry of this machine. There is no terminal here: `tests/unit/add-optional.test.ts` has one.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertNoLinkOut,
  serveNpmPackage,
  writePackage,
  type NpmRegistry,
} from "../npm-registry.js";
import { isAbsent, machinePath } from "../package-managers.js";
import { KIT, optionalPackages } from "../optional-kits.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));
const CONFIG = "export default { modules: [] };\n";
const WITH_KIT = `import platformer from "${KIT}/module";\nexport default { modules: [platformer()] };\n`;

let top: string;
let game: string;
let work: string;
let npm: NpmRegistry;
let registry: string;

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-optional-"));
  await fs.mkdir(GENERATED, { recursive: true });
  top = await fs.mkdtemp(path.join(GENERATED, "add-optional-"));
  game = top;
  registry = await useRegistry({ modules: [] });
  npm = await serveNpmPackage(work, ...optionalPackages);
  const caches = {
    npm_config_cache: "npm",
    npm_config_store_dir: "pnpm",
    npm_config_cache_dir: "pnpm-cache", // As in `useCaches`.
    YARN_CACHE_FOLDER: "yarn",
    BUN_INSTALL_CACHE_DIR: "bun",
  };
  for (const [name, folder] of Object.entries(caches)) vi.stubEnv(name, path.join(work, folder));
  vi.stubEnv("PATH", machinePath());
  // Without these, npm asks the public registry.
  vi.stubEnv("npm_config_audit", "false");
  vi.stubEnv("npm_config_update_notifier", "false");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await npm.close();
  await releaseRegistry(registry);
  await fs.rm(work, { recursive: true, force: true });
  await fs.rm(top, { recursive: true, force: true });
});

const read = (file: string) => fs.readFile(path.join(game, file), "utf8");
const config = () => read("gwen.config.ts");
const listed = async (): Promise<unknown> => JSON.parse(await read("package.json")).dependencies;

/** A game that `manager` installed, with its lock file. */
async function start(manager: string, dependencies = {}, text = CONFIG) {
  const own = { "@me/base": "1.0.0", ...dependencies };
  const manifest = { type: "module", private: true, dependencies: own };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(game, ".npmrc"), `@me:registry=${npm.url}\n`);
  await fs.writeFile(path.join(game, "gwen.config.ts"), text);
  if (manager === "pnpm") await fs.writeFile(path.join(game, "pnpm-workspace.yaml"), "");
  await promisify(execFile)(manager, ["install"], { cwd: game });
  await assertNoLinkOut(game);
}

/** Runs `gwen add` of the kit, and gives what it says on one line. */
async function add(...args: string[]) {
  const { code, out, error } = await runGwen(game, "add", KIT, ...args);
  return { code, said: (out + error).replace(/\s+/g, " ") };
}

/** The modules of the game, as the build loads them. */
async function modules(): Promise<unknown> {
  const { code, out, error } = await runGwen(game, "info", "--json");
  expect(error).toBe("");
  expect(code).toBe(0);
  const { modules: all }: { modules: { name: string }[] } = JSON.parse(out);
  return all.map(({ name }) => name).filter((name) => name.startsWith("@me/"));
}

describe("gwen add of a kit with optional slots", { timeout: 60_000 }, () => {
  for (const manager of ["pnpm", "npm", "yarn", "bun"]) {
    it.skipIf(isAbsent(manager))(
      `with ${manager}: --yes takes them all, in the ranges of the kit, and a second run changes nothing`,
      async () => {
        await start(manager);

        const { code, said } = await add("--yes");

        expect(said).toContain(`${KIT} installed and registered`);
        expect(code).toBe(0);
        expect(await listed()).toMatchObject({
          "@me/pad": expect.stringContaining("1.0.0"),
          "@me/camera": expect.stringContaining("1.0.0"),
          "@me/sound": expect.stringContaining("1.0.0"),
        });
        expect(await config()).toContain("platformer()");
        expect(await modules()).toEqual(
          expect.arrayContaining([KIT, "@me/pad", "@me/camera", "@me/sound"]),
        );

        const before = [await read("package.json"), await config()];
        npm.requests.length = 0;
        expect((await add()).code).toBe(0);
        expect(npm.requests).toEqual([]);
        expect([await read("package.json"), await config()]).toEqual(before);
      },
    );
  }

  it("--without leaves one out, asks nothing, and the game loads", async () => {
    await start("npm");

    const { code, said } = await add("--without", "camera");

    expect(said).not.toContain("works without");
    expect(code).toBe(0);
    expect(await listed()).toMatchObject({ "@me/sound": expect.any(String) });
    expect(await listed()).not.toHaveProperty(["@me/camera"]);
    expect(await config()).toContain("platformer({ modules: { camera: false } })");
    expect(await modules()).not.toContain("@me/camera");
  });

  it("with no answer: stops, names the slots, and the next run installs nothing twice", async () => {
    await start("npm");

    const { code, said } = await add();

    expect(code).toBe(1);
    expect(said).toContain("camera (@me/camera)");
    expect(said).toContain("sound (@me/sound)");
    expect(said).toContain(`Installed: ${KIT}, @me/pad. The config is unchanged.`);
    expect(said).toContain(`"gwen add ${KIT} --yes"`);
    expect(said).toContain(`"gwen add ${KIT} --without camera,sound"`);
    expect(await config()).toBe(CONFIG);
    expect(await listed()).not.toHaveProperty(["@me/camera"]);

    npm.requests.length = 0;
    expect((await add("--without", "camera,sound")).code).toBe(0);
    expect(npm.requests).toEqual([]);
    expect(await config()).toContain("platformer({ modules: { camera: false, sound: false } })");
  });

  it.each(["lens", "camera,lens"])(
    "--without %s: stops on the unknown name, with the list, before the optional installs",
    async (names) => {
      await start("npm");

      const { code, said } = await add("--without", names, "--yes");

      expect(code).toBe(1);
      expect(said).toContain(`"lens" is not an optional slot of ${KIT}`);
      expect(said).toMatch(/camera \(@me\/camera(, off)?\)/);
      expect(await config()).toBe(CONFIG);
      expect(await listed()).not.toHaveProperty(["@me/sound"]);
    },
  );

  it("--without on a module that has no optional slot: stops", async () => {
    await start("npm");

    const { code, out, error } = await runGwen(game, "add", "@me/pad", "--without", "camera");

    expect(out + error).toContain('"camera" is not an optional slot of @me/pad, which has none');
    expect(code).toBe(1);
    expect(await config()).toBe(CONFIG);
  });

  it("an optional package that does not install: the config stays, and says what is there", async () => {
    await start("npm", { "@me/broken": "1.0.0" });

    const { code, out, error } = await runGwen(game, "add", "@me/broken", "--yes");

    expect(code).toBe(1);
    expect(out + error).toContain("Failed to install @me/gone@^1.0.0");
    expect(out + error).toContain("Installed: @me/broken. The config is unchanged.");
    expect(await config()).toBe(CONFIG);
  });

  describe("that brings a kit with optional slots", () => {
    const addWorld = async (...args: string[]) => {
      const { code, out, error } = await runGwen(game, "add", "@me/world", ...args);
      return { code, said: (out + error).replace(/\s+/g, " ") };
    };

    it("--yes takes the slots of both", async () => {
      await start("npm");

      expect((await addWorld("--yes")).code).toBe(0);

      expect(await config()).toContain("world()");
      expect(await modules()).toEqual(expect.arrayContaining([KIT, "@me/camera", "@me/sound"]));
    });

    it("--without takes the path of a slot of the second kit", async () => {
      await start("npm");

      const { code } = await addWorld("--without", "my-kit.camera");

      expect(code).toBe(0);
      expect(await config()).toContain(
        'world({ modules: { "my-kit": { modules: { camera: false } } } })',
      );
      expect(await modules()).not.toContain("@me/camera");
      expect(await modules()).toContain("@me/sound");
    });

    it("names the slots of the second kit once it is there", async () => {
      await start("npm", { [KIT]: "1.0.0", "@me/pad": "1.0.0" });

      const { code, said } = await addWorld();

      expect(said).toContain(`my-kit (${KIT}, installed)`);
      expect(said).toContain("my-kit.camera (@me/camera)");
      expect(code).toBe(1);
    });
  });

  describe("that the config has already", () => {
    beforeEach(() => start("npm", { [KIT]: "1.0.0", "@me/pad": "1.0.0" }, WITH_KIT));

    it("--yes installs what is missing, and the config does not change", async () => {
      const { code, said } = await add("--yes");

      expect(said).not.toContain("The config has an error");
      expect(code).toBe(0);
      expect(await config()).toBe(WITH_KIT);
      expect(await modules()).toEqual(expect.arrayContaining(["@me/camera", "@me/sound"]));
    });

    it("--without installs the others, stops, and what it shows makes the game load", async () => {
      const { code, said } = await add("--without", "camera");

      const call = "platformer({ modules: { camera: false } })";
      expect(said).toContain(call);
      expect(code).toBe(1);
      expect(await config()).toBe(WITH_KIT);
      expect(await listed()).not.toHaveProperty(["@me/camera"]);
      expect(await listed()).toHaveProperty(["@me/sound"]);

      await fs.writeFile(path.join(game, "gwen.config.ts"), WITH_KIT.replace("platformer()", call));
      expect(await modules()).not.toContain("@me/camera");
      expect((await add("--without", "camera")).code).toBe(0);
    });
  });

  it("npm puts the kit in the root of the workspace: takes its slots there", async () => {
    game = path.join(top, "game");
    await fs.mkdir(game);
    const workspace = { workspaces: ["game"], dependencies: { "@me/base": "1.0.0" } };
    await fs.writeFile(path.join(top, "package.json"), JSON.stringify(workspace));
    await fs.writeFile(path.join(top, ".npmrc"), `@me:registry=${npm.url}\n`);
    await fs.writeFile(path.join(game, "package.json"), '{ "name": "game", "type": "module" }');
    await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
    await promisify(execFile)("npm", ["install"], { cwd: top });
    await assertNoLinkOut(top);

    expect((await add("--without", "camera")).code).toBe(0);

    expect(await config()).toContain("platformer({ modules: { camera: false } })");
    expect(await listed()).toHaveProperty(["@me/sound"]);
  });

  it("in the repository of the kit: takes this kit, and does not install it there", async () => {
    const kit = optionalPackages.find(({ name }) => name === KIT);
    if (kit === undefined) throw new Error(`no ${KIT}`);
    await writePackage(top, kit);
    await fs.writeFile(path.join(top, ".npmrc"), `@me:registry=${npm.url}\n`);
    await promisify(execFile)("npm", ["install"], { cwd: top });
    await assertNoLinkOut(top);
    game = path.join(top, "playground");
    await fs.mkdir(game);
    await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);

    const { code, said } = await add("--without", "camera");

    expect(said).toContain(`${KIT} installed and registered`);
    expect(code).toBe(0);
    expect(npm.requests).not.toContain(`/${KIT}`);
    const { dependencies, devDependencies } = JSON.parse(await read("../package.json"));
    expect({ dependencies, devDependencies }).toEqual({ devDependencies: { "@me/sound": "^1.0.0" } });
    expect(await config()).toContain("platformer({ modules: { camera: false } })");
    expect(await modules()).toEqual(expect.arrayContaining([KIT, "@me/pad", "@me/sound"]));

    const before = [await read("../package.json"), await config()];
    npm.requests.length = 0;
    const again = await add("--without", "camera");
    expect(again.said).toContain(`${KIT} is in the config`);
    expect(again.code).toBe(0);
    expect(npm.requests).toEqual([]);
    expect([await read("../package.json"), await config()]).toEqual(before);
  });

  it("a config that the command cannot write: installs, and shows the lines", async () => {
    const text = "const list = () => [];\nexport default { modules: list() };\n";
    await start("npm", {}, text);

    const { code, said } = await add("--without", "camera");

    expect(said).toContain(`import platformer from "${KIT}/module"`);
    expect(said).toContain("platformer({ modules: { camera: false } })");
    expect(said).toContain("@me/sound");
    expect(code).toBe(1);
    expect(await config()).toBe(text);
  });
});
