/**
 * `gwen add` of a kit that the game lists in its `peerDependencies`: the real command, with each real
 * package manager and a registry of this machine.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertNoLinkOut, serveNpmPackage, writeYarn4, type NpmRegistry } from "../npm-registry.js";
import { isAbsent, useCaches } from "../package-managers.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));
const run = promisify(execFile);

const module = (name: string, version: string, peerDependencies = {}, brings = "") => ({
  name,
  version,
  manifest: { type: "module", exports: { "./module": "./module.js" }, peerDependencies },
  files: {
    "module.js": `import { defineGwenModule } from "@gwenjs/kit/module";\n${brings && `import brought from "${brings}/module";\n`}export default defineGwenModule({ meta: { name: "${name}" }, ${brings && "modules: () => ({ pad: brought() }), "}setup() {} });\n`,
  },
});

let game: string;
let work: string;
let npm: NpmRegistry;
let registry: string;

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-peers-"));
  await fs.mkdir(GENERATED, { recursive: true });
  game = await fs.mkdtemp(path.join(GENERATED, "add-peers-"));
  registry = await useRegistry({ modules: [] });
  npm = await serveNpmPackage(
    work,
    module("@me/base", "1.0.0"),
    module("@me/pad", "1.0.0"),
    module("@me/pad", "2.0.0"),
    module("@me/kit", "1.0.0", { "@me/pad": "^1.0.0" }, "@me/pad"),
  );
  useCaches(work);
  // In a CI, yarn 4 refuses the first install, which writes its lock file.
  vi.stubEnv("YARN_ENABLE_IMMUTABLE_INSTALLS", "false");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await npm.close();
  await releaseRegistry(registry);
  await fs.rm(work, { recursive: true, force: true });
  await fs.rm(game, { recursive: true, force: true });
});

const read = async (file: string) => JSON.parse(await fs.readFile(path.join(game, file), "utf8"));
const write = (file: string, text: string) => fs.writeFile(path.join(game, file), text);
const versionOf = async (name: string): Promise<unknown> =>
  (await read(`node_modules/${name}/package.json`)).version;

const IN_DEV = { devDependencies: { "@me/pad": "2.0.0" } };
const NO_MODULE = "export default { modules: [] };\n";
const CONFIG = `import kit from "@me/kit/module";\nexport default { modules: [kit()] };\n`;

const MANAGERS = ["npm", "pnpm", "pnpm without peers", "yarn", "yarn 4", "bun"];
const BASE = { type: "module", private: true, dependencies: { "@me/base": "1.0.0" } };

/** A game that lists `own`, and has what `first` lists on the disk. */
async function start(manager: string, own: object, first: object = BASE) {
  const [command = ""] = manager.split(" ");
  await write("package.json", JSON.stringify(first));
  await write(".npmrc", `@me:registry=${npm.url}\n`);
  await write("gwen.config.ts", NO_MODULE);
  if (manager === "yarn 4") await writeYarn4(game, npm.url);
  // Else pnpm takes the workspace of the tests.
  const setting = manager === "pnpm without peers" ? "autoInstallPeers: false\n" : "";
  if (command === "pnpm") await write("pnpm-workspace.yaml", setting);
  await run(command, ["install"], { cwd: game });
  await assertNoLinkOut(game);
  await write("package.json", JSON.stringify({ ...BASE, ...own }));
}

/** Runs `gwen add`, then the package manager: the game keeps what the command installed. */
async function add(manager: string, name: string, ...args: string[]) {
  const { code, out, error } = await runGwen(game, "add", name, ...args);
  expect(out + error).not.toContain("[error]");
  // npm changes the plugin when it installs the kit.
  if (manager !== "npm") expect(out + error).not.toContain("which gwen add did not ask for");
  expect(code).toBe(0);
  await run(manager.split(" ")[0] ?? "", ["install"], { cwd: game });
}

const isOut = (manager: string) => isAbsent(manager.split(" ")[0] ?? "");

describe.each(MANAGERS)(
  "gwen add of a peer of the game, with %s",
  { timeout: 60_000 },
  (manager) => {
    const PEERS = { "@me/kit": "1.0.0", "@me/pad": "^1.0.0" };

    it.skipIf(isOut(manager)).each([
      { which: "the kit and its plugin", own: { peerDependencies: PEERS } },
      {
        which: "only the plugin",
        own: {
          dependencies: { ...BASE.dependencies, "@me/kit": "1.0.0" },
          peerDependencies: { "@me/pad": "^1.0.0" },
        },
      },
    ])("installs $which, and the peerDependencies stay", async ({ own }) => {
      await start(manager, own);

      await add(manager, "@me/kit");

      expect([await versionOf("@me/kit"), await versionOf("@me/pad")]).toEqual(["1.0.0", "1.0.0"]);
      expect(await fs.readFile(path.join(game, "gwen.config.ts"), "utf8")).toContain("kit()");
      // The others install the `peerDependencies` of the game.
      const isAdded = ["yarn", "yarn 4", "pnpm without peers"].includes(manager);
      const added = isAdded ? { devDependencies: own.peerDependencies } : {};
      expect(await read("package.json")).toEqual({ ...BASE, ...own, ...added });
    });

    const peerDependencies = { "@me/pad": ">=1.0.0" };

    it.skipIf(isOut(manager)).each([
      { where: "only there", more: {} },
      { where: "in the devDependencies too", more: IN_DEV },
    ])("a new kit changes a peer out of its range, listed $where", async ({ more }) => {
      const own = { ...BASE, peerDependencies, ...more };
      await start(manager, own, own);

      await add(manager, "@me/kit", "--yes");

      expect([await versionOf("@me/kit"), await versionOf("@me/pad")]).toEqual(["1.0.0", "1.0.0"]);
      // For bun, a new version of a peer is a new range there: the author said yes to it.
      const isWritten = manager === "bun" && !("devDependencies" in more);
      const range = isWritten ? "^1.0.0" : ">=1.0.0";
      const game = await read("package.json");
      expect(game.peerDependencies).toEqual({ "@me/pad": range });
      // Every pnpm needs `-D` here: it does not write the version without it.
      const isInDev = "devDependencies" in more || !["npm", "bun"].includes(manager);
      expect(Object.keys(game.devDependencies ?? {})).toEqual(isInDev ? ["@me/pad"] : []);
    });

    // npm does not install such a game.
    it.skipIf(isOut(manager) || manager === "npm")(
      "the plugin itself is out of the range of a kit of the game",
      async () => {
        const dependencies = { ...BASE.dependencies, "@me/kit": "1.0.0" };
        const own = { ...BASE, dependencies, peerDependencies, ...IN_DEV };
        await start(manager, own, own);
        await write("gwen.config.ts", CONFIG);

        await add(manager, "@me/pad", "--yes");

        expect(await versionOf("@me/pad")).toBe("1.0.0");
        const { devDependencies, ...rest } = await read("package.json");
        expect(rest).toEqual({ ...BASE, dependencies, peerDependencies });
        expect(Object.keys(devDependencies)).toEqual(["@me/pad"]);
      },
    );
  },
);

describe("gwen add of a peer of the root of the workspace", { timeout: 60_000 }, () => {
  const KIT = { dependencies: { "@me/kit": "1.0.0" } };
  const cases = ["pnpm without peers", "yarn", "yarn 4"].flatMap((manager) => [
    { manager, by: "the root", added: "@me/pad", root: KIT, own: {}, config: CONFIG },
    { manager, by: "the game", added: "@me/pad", root: {}, own: KIT, config: CONFIG },
    { manager, by: "the command", added: "@me/kit", root: {}, own: {}, config: NO_MODULE },
  ]);

  it.each(cases)("$manager, the kit installed by $by: the game loads", async (each) => {
    const { manager, added, root, own, config } = each;
    const [command = ""] = manager.split(" ");
    if (isOut(manager)) return;
    const peerDependencies = { "@me/pad": "^1.0.0" };
    const top = { name: "top", private: true, workspaces: ["games/*"], ...root };
    const one = { name: "one", version: "1.0.0", type: "module", ...own };
    const member = path.join(game, "games/one");
    await fs.mkdir(member, { recursive: true });
    await write("package.json", JSON.stringify({ ...top, peerDependencies }));
    await write("games/one/package.json", JSON.stringify(one));
    await write("games/one/gwen.config.ts", config);
    for (const folder of [".", "games/one"]) {
      await write(`${folder}/.npmrc`, `@me:registry=${npm.url}\n`);
    }
    if (manager === "yarn 4") await writeYarn4(game, npm.url);
    if (command === "pnpm") {
      await write("pnpm-workspace.yaml", 'packages: ["games/*"]\nautoInstallPeers: false\n');
    }
    await run(command, ["install"], { cwd: game });
    await assertNoLinkOut(game);

    const { code, out, error } = await runGwen(member, "add", added, "--yes");

    expect(out + error).not.toContain("[error]");
    expect(code).toBe(0);
    expect(out).toContain(
      `@me/pad@^1.0.0: in ${await fs.realpath(game)}, whose package.json lists`,
    );
    const after = await runGwen(member, "doctor");
    expect(after.out + after.error).toContain("✓ packages of the modules: 2 module(s) checked");
    const { devDependencies, ...rest } = await read("package.json");
    expect(rest).toEqual({ ...top, peerDependencies });
    expect(devDependencies).toEqual(peerDependencies);
  });
});
