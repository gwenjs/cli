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
import { packageDir } from "../../src/core/brought-module.js";
import {
  assertNoLinkOut,
  serveNpmPackage,
  writePackage,
  writeYarn4,
  type NpmRegistry,
} from "../npm-registry.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));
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
    { ...plugin("@me/pad", "2.0.0"), tag: "integration" },
    plugin("@me/sound", "1.0.0"),
    plugin(KIT, "1.0.0", {
      peerDependencies: { "@me/pad": RANGE, "@me/sound": "^1.0.0" },
      peerDependenciesMeta: { "@me/sound": { optional: true } },
    }),
    plugin("@me/duo", "1.0.0", { peerDependencies: { "@me/pad": RANGE, "@me/wide": "^1.0.0" } }),
    plugin("@me/moved", "1.0.0", { peerDependencies: { "@me/wide": "^1.0.0" } }),
    plugin("@me/moved", "2.0.0", { peerDependencies: { "@me/wide": "^2.0.0" } }),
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
    // pnpm keeps what a registry said by its port, and a later test can get the same port.
    npm_config_cache_dir: "pnpm-cache",
    YARN_CACHE_FOLDER: "yarn",
    YARN_GLOBAL_FOLDER: "yarn4",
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
async function start(manager: Manager, dependencies: Record<string, string> = {}, more = {}) {
  const own = { "@me/base": "1.0.0", ...dependencies };
  const manifest = { type: "module", private: true, dependencies: own, ...more };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(game, ".npmrc"), `@me:registry=${npm.url}\n`);
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  // Else pnpm takes the workspace of the cli.
  const packages = "workspaces" in more ? "packages: [pad]\n" : "";
  if (manager === "pnpm") await fs.writeFile(path.join(game, "pnpm-workspace.yaml"), packages);
  await promisify(execFile)(manager, ["install"], { cwd: game });
  await assertNoLinkOut(game);
}

const FOLDER = { "@me/wide": "file:./wide" };

/** Makes the folder of `FOLDER` in `top`, in a version that the registry does not have. */
const writeFolder = () => writePackage(path.join(top, "wide"), plugin("@me/wide", "1.5.0"));

/** A game in an npm workspace, whose root lists `@me/base`. */
async function startInWorkspace(ofRoot = {}, dependencies = {}, workspaces = ["game"]) {
  game = path.join(top, "game");
  await fs.mkdir(game);
  if (workspaces.length > 1) await writePackage(path.join(game, "pad"), plugin("@me/pad", "2.5.0"));
  const workspace = { workspaces, dependencies: { "@me/base": "1.0.0", ...ofRoot } };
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

      it.each([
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
          isAdded ? { ...own, dependencies: { ...dependencies, ...pad } } : own,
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
  ).filter(({ manager }) => !absent(manager));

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

    it.skipIf(absent("yarn"))(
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

    it.each(MANAGERS.filter((manager) => !absent(manager)))(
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
    await releaseRegistry(registry);
    const requires = { services: ["fixture:svc"] };
    registry = await useRegistry({
      modules: [
        entry("sound", { npm: "@me/sound", requires }),
        entry("world", { npm: "@me/world", requires }),
        entry("schema", { npm: "@me/schema", provides: ["fixture:svc"] }),
      ],
    });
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
