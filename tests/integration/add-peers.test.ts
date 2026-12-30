/**
 * `gwen add` of a kit that the game lists in its `peerDependencies`: the real command, with each real
 * package manager and a registry of this machine.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertNoLinkOut, writePackage, writeYarn4 } from "../npm-registry.js";
import {
  run,
  DUO,
  OPTIONAL,
  game,
  npm,
  setUp,
  tearDown,
  read,
  write,
  versionOf,
  NO_MODULE,
  CONFIG,
  TO_ADD,
  isOut,
} from "../peers-game.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

let registry: string;

beforeEach(async () => {
  registry = await useRegistry({ modules: [] });
  await setUp();
});

afterEach(async () => {
  await tearDown();
  await releaseRegistry(registry);
});

const IN_DEV = { devDependencies: { "@me/pad": "2.0.0" } };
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

    const optional = { peerDependencies: { "@me/pad": "^1.0.0" }, ...OPTIONAL };
    // The default pnpm installs an optional peer.
    const isInDev = manager !== "pnpm";
    const added = isInDev ? { devDependencies: optional.peerDependencies } : {};

    it.skipIf(isOut(manager))("installs an optional peer, which stays one", async () => {
      await start(manager, optional);

      await add(manager, "@me/pad");

      expect(await versionOf("@me/pad")).toBe("1.0.0");
      expect(await fs.readFile(path.join(game, "gwen.config.ts"), "utf8")).toContain("pad()");
      expect(await read("package.json")).toEqual({ ...BASE, ...optional, ...added });
    });

    it.skipIf(isOut(manager))("the command that adds an optional peer installs it", async () => {
      await start(manager, optional);
      const { out } = await runGwen(game, "add", "@me/loose");
      const [, command = "no command"] = TO_ADD.exec(out) ?? [];

      await run("sh", ["-c", command], { cwd: game });

      await expect(versionOf("@me/pad")).resolves.toBe("1.0.0");
      expect(await read("package.json")).toMatchObject({ ...optional, ...added });
    });

    // npm does not install such a game.
    it.skipIf(isOut(manager) || manager === "npm").each([
      { where: "in the devDependencies too", more: IN_DEV },
      { where: "as optional", more: OPTIONAL },
    ])(
      "the plugin itself is out of the range of a kit of the game, listed $where",
      async ({ more }) => {
        const dependencies = { ...BASE.dependencies, "@me/kit": "1.0.0" };
        const own = { ...BASE, dependencies, peerDependencies, ...more };
        await start(manager, own, { ...own, ...IN_DEV });
        await write("gwen.config.ts", CONFIG);

        await add(manager, "@me/pad", "--yes");

        expect(await versionOf("@me/pad")).toBe("1.0.0");
        const { devDependencies, ...rest } = await read("package.json");
        const meta = "devDependencies" in more ? {} : more;
        expect(rest).toEqual({ ...BASE, dependencies, peerDependencies, ...meta });
        expect(Object.keys(devDependencies ?? {})).toEqual(["@me/pad"]);
      },
    );
  },
);

describe("npm refuses the module for a version of the game", { timeout: 60_000 }, () => {
  const dependencies = { ...BASE.dependencies, "@me/other": "2.0.0" };

  it("an optional peer is that module: it is installed with the new version", async () => {
    const meta = { peerDependenciesMeta: { "@me/duo": { optional: true } } };
    const peers = { peerDependencies: { "@me/duo": "^1.0.0" }, ...meta };
    await start("npm", { dependencies, ...peers }, { ...BASE, dependencies });

    await add("npm", "@me/duo", "--yes");

    await expect(versionOf("@me/duo")).resolves.toBe("1.0.0");
    expect(await versionOf("@me/other")).toBe("1.0.0");
    expect(await read("package.json")).toMatchObject(peers);
  });

  it("an optional peer has to change, and gives what the module asks for: asks once", async () => {
    await releaseRegistry(registry);
    const requires = { services: ["fixture:svc"] };
    registry = await useRegistry({
      modules: [
        entry("duo", { npm: "@me/duo", requires }),
        entry("pad", { npm: "@me/pad", provides: requires.services }),
      ],
    });
    await start("npm", { peerDependencies: { "@me/pad": "^2.0.0" }, ...OPTIONAL });

    const { code, out, error } = await runGwen(game, "add", "@me/duo", "--yes");

    expect(code).toBe(0);
    expect((out + error).match(/A version of the game has to change/g)).toHaveLength(1);
    expect([await versionOf("@me/duo"), await versionOf("@me/pad")]).toEqual(["1.0.0", "1.0.0"]);
  });

  it("an optional peer and another package are out of range: gwen doctor repairs both", async () => {
    const own = {
      dependencies: { ...dependencies, "@me/duo": "1.0.0" },
      peerDependencies: { "@me/pad": "^2.0.0" },
      ...OPTIONAL,
    };
    await start("npm", own, { ...BASE, dependencies, ...IN_DEV });
    // npm installs no such game: the author changed the versions.
    await writePackage(path.join(game, "node_modules/@me/duo"), DUO);
    await write("gwen.config.ts", CONFIG.replaceAll("kit", "duo"));
    const { out, error } = await runGwen(game, "doctor");
    expect(out + error).toContain("@me/pad is in version 2.0.0");
    const [, commands = "exit 1"] = /To repair, run:\n((?: {6}.+\n)+)/.exec(out + error) ?? [];

    await run("sh", ["-ec", commands], { cwd: game });

    expect([await versionOf("@me/pad"), await versionOf("@me/other")]).toEqual(["1.0.0", "1.0.0"]);
  });
});

it.skipIf(isOut("bun"))(
  "bun, an optional peer out of its range: gwen doctor repairs it",
  { timeout: 60_000 },
  async () => {
    const dependencies = { ...BASE.dependencies, "@me/kit": "1.0.0" };
    const own = { dependencies, peerDependencies: { "@me/pad": ">=1.0.0" }, ...OPTIONAL };
    await start("bun", own, { ...BASE, ...own, ...IN_DEV });
    await write("gwen.config.ts", CONFIG);
    const { out, error } = await runGwen(game, "doctor");
    expect(out + error).toContain("@me/pad is in version 2.0.0");
    const [, command = "no command"] = /To repair, run:\s+(.+)/.exec(out + error) ?? [];

    await run("sh", ["-c", command], { cwd: game });

    expect(await versionOf("@me/pad")).toBe("1.0.0");
    expect(await read("package.json")).toMatchObject(own);
  },
);
