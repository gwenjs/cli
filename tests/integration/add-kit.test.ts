/**
 * `gwen add <kit>` installs what the kit needs: the real command, with each real package manager and
 * a registry of this machine.
 */

import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertNoLinkOut, serveNpmPackage, type NpmRegistry } from "../npm-registry.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated", import.meta.url));
const KIT = "@me/platformer";
/** Two limits, so a range with a space goes through each package manager. */
const RANGE = ">=1.0.0 <2.0.0";
const CONFIG = "export default { modules: [] };\n";
const MANAGERS = ["pnpm", "npm", "yarn", "bun"] as const;
type Manager = (typeof MANAGERS)[number];

/** A machine can have no bun or no yarn. In the CI, a package manager that is not there must fail. */
const absent = (manager: Manager) =>
  process.env["CI"] === undefined && spawnSync(manager, ["--version"]).error !== undefined;

const plugin = (name: string, version: string, manifest: Record<string, unknown> = {}) => ({
  name,
  version,
  manifest: { type: "module", exports: { "./module": "./module.js" }, ...manifest },
  files: {
    "module.js": `import { defineGwenModule } from "@gwenjs/kit/module";\nexport default defineGwenModule({ meta: { name: "${name}" }, setup() {} });\n`,
  },
});

let game: string;
/** The folder of the test: the game, or the workspace of the game. */
let top: string;
let work: string;
let npm: NpmRegistry;
let registry: string;

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-kit-"));
  await fs.mkdir(GENERATED, { recursive: true });
  top = await fs.mkdtemp(path.join(GENERATED, "add-kit-"));
  game = top;
  registry = await useRegistry({ modules: [] });
  npm = await serveNpmPackage(
    work,
    plugin("@me/base", "1.0.0"),
    plugin("@me/pad", "1.0.0"),
    plugin("@me/pad", "1.1.0"),
    plugin("@me/pad", "2.0.0"),
    plugin("@me/sound", "1.0.0"),
    plugin(KIT, "1.0.0", {
      peerDependencies: { "@me/pad": RANGE, "@me/sound": "^1.0.0" },
      peerDependenciesMeta: { "@me/sound": { optional: true } },
    }),
    plugin("@me/world", "1.0.0", { peerDependencies: { "@me/pad": RANGE } }),
    plugin("@me/adventure", "1.0.0", { peerDependencies: { "@me/world": "^1.0.0" } }),
    plugin("@me/stuck", "1.0.0", { peerDependencies: { "@me/gone": "^1.0.0" } }),
    plugin("@me/schema", "1.0.0"),
    plugin("@me/wide", "1.0.0"),
    plugin("@me/wide", "2.0.0"),
    plugin("@me/holder", "1.0.0", { dependencies: { "@me/schema": "^1.0.0" } }),
    plugin("@me/extra", "1.0.0", { peerDependencies: { "@me/base": "^9.0.0" } }),
    // Of all of these, only `@me/gone` is a reason to refuse it.
    plugin("@me/lost", "1.0.0", {
      peerDependencies: {
        "@me/base": "^1.0.0",
        "@me/schema": "^1.0.0",
        "@me/wide": "^1.0.0",
        "@me/extra": "^1.0.0",
        "@me/gone": "^1.0.0",
      },
      peerDependenciesMeta: { "@me/extra": { optional: true } },
    }),
  );
  const caches = {
    npm_config_cache: "npm",
    npm_config_store_dir: "pnpm",
    YARN_CACHE_FOLDER: "yarn",
    BUN_INSTALL_CACHE_DIR: "bun",
  };
  for (const [name, folder] of Object.entries(caches)) vi.stubEnv(name, path.join(work, folder));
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
const listed = async (): Promise<unknown> => JSON.parse(await read("package.json")).dependencies;
const versionOf = async (name: string): Promise<unknown> =>
  JSON.parse(await read(`node_modules/${name}/package.json`)).version;

/** A game that `manager` installed, with its lock file. */
async function start(manager: Manager, dependencies: Record<string, string> = {}) {
  const manifest = { type: "module", dependencies: { "@me/base": "1.0.0", ...dependencies } };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(game, ".npmrc"), `@me:registry=${npm.url}\n`);
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  // Else pnpm takes the workspace of the cli.
  if (manager === "pnpm") await fs.writeFile(path.join(game, "pnpm-workspace.yaml"), "");
  await promisify(execFile)(manager, ["install"], { cwd: game });
  await assertNoLinkOut(game);
}

const FOLDER = { "@me/wide": "file:./wide" };

/** Makes the folder of `FOLDER` in `top`, in a version that the registry does not have. */
async function writeFolder() {
  await fs.mkdir(path.join(top, "wide"));
  const manifest = { name: "@me/wide", version: "1.5.0" };
  await fs.writeFile(path.join(top, "wide/package.json"), JSON.stringify(manifest));
}

/** A game in an npm workspace, whose root lists `@me/base`. */
async function startInWorkspace(ofRoot = {}, dependencies = {}) {
  game = path.join(top, "game");
  await fs.mkdir(game);
  const workspace = { workspaces: ["game"], dependencies: { "@me/base": "1.0.0", ...ofRoot } };
  await fs.writeFile(path.join(top, "package.json"), JSON.stringify(workspace));
  await fs.writeFile(path.join(top, ".npmrc"), `@me:registry=${npm.url}\n`);
  const manifest = { name: "game", type: "module", dependencies };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  await promisify(execFile)("npm", ["install"], { cwd: top });
  await assertNoLinkOut(top);
}

/** Runs `gwen add`, and gives what it says on one line. */
async function add(...args: string[]) {
  const { code, out, error } = await runGwen(game, "add", ...args);
  return { code, said: (out + error).replace(/\s+/g, " ") };
}

const PAD_OUT_OF_RANGE = { "@me/pad": "2.0.0" };

for (const manager of MANAGERS) {
  describe.skipIf(absent(manager))(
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

  it.skipIf(absent("yarn"))("a package fails to install: says that the kit is there", async () => {
    await start("yarn");

    const { code, said } = await add("@me/stuck");

    expect(code).toBe(1);
    expect(said).toContain("Failed to install @me/gone@^1.0.0");
    expect(said).toContain("Installed: @me/stuck. The config is unchanged.");
    expect(await listed()).toHaveProperty(["@me/stuck"]);
    expect(await read("gwen.config.ts")).toBe(CONFIG);
  });
});
