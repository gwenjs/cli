/**
 * `gwen add` in a game of a workspace, for a plugin that `peerDependencies` list: the real command, with
 * each real package manager and a registry of this machine.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertNoLinkOut, writePackage, writeYarn4, type FixturePackage } from "../npm-registry.js";
import {
  run,
  PAD,
  PAD_2,
  WITH_PAD,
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
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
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

describe("gwen add of a peer of the root of the workspace", { timeout: 60_000 }, () => {
  const KIT = { dependencies: { "@me/kit": "1.0.0" } };
  const peerDependencies = { "@me/pad": "^1.0.0" };
  const TOP = { name: "top", private: true, workspaces: ["games/*"], peerDependencies };
  const ADDED = { devDependencies: peerDependencies };

  /** A workspace that `manager` installed. Gives the folder of its game. */
  async function startMember(manager: string, top: object, own = {}, config = NO_MODULE) {
    const [command = ""] = manager.split(" ");
    const one = { name: "one", version: "1.0.0", type: "module", ...own };
    const member = path.join(game, "games/one");
    await fs.mkdir(member, { recursive: true });
    await write("package.json", JSON.stringify(top));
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
    return member;
  }

  const cases = ["pnpm without peers", "yarn", "yarn 4"].flatMap((manager) => [
    { manager, by: "the root", added: "@me/pad", root: KIT, own: {}, config: CONFIG },
    { manager, by: "the game", added: "@me/pad", root: {}, own: KIT, config: CONFIG },
    { manager, by: "the command", added: "@me/kit", root: {}, own: {}, config: NO_MODULE },
  ]);

  it.each(cases)("$manager, the kit installed by $by: the game loads", async (each) => {
    const { manager, added, root, own, config } = each;
    if (isOut(manager)) return;
    const top = { ...TOP, ...root };
    const member = await startMember(manager, top, own, config);

    const { code, out, error } = await runGwen(member, "add", added, "--yes");

    expect(out + error).not.toContain("[error]");
    expect(code).toBe(0);
    expect(out).toContain(
      `@me/pad@^1.0.0: in ${await fs.realpath(game)}, whose package.json lists`,
    );
    const after = await runGwen(member, "doctor");
    expect(after.out + after.error).toContain("✓ packages of the modules: 2 module(s) checked");
    expect(await read("package.json")).toEqual({ ...top, ...ADDED });
  });

  describe.each(["npm", "bun"])("%s, an optional peer", (manager) => {
    const top = { ...TOP, ...OPTIONAL };

    it.skipIf(isOut(manager))("goes in the root, and the game loads", async () => {
      const member = await startMember(manager, top);

      const { code, out, error } = await runGwen(member, "add", "@me/pad");

      expect(out + error).not.toContain("[error]");
      expect(code).toBe(0);
      const after = await runGwen(member, "doctor");
      expect(after.out + after.error).toContain("✓ packages of the modules: 1 module(s) checked");
      expect(await read("package.json")).toEqual({ ...top, ...ADDED });
    });

    it.skipIf(isOut(manager))("the command that adds it works from the game", async () => {
      const member = await startMember(manager, top);
      const { out } = await runGwen(member, "add", "@me/loose");
      const [, command = "no command"] = TO_ADD.exec(out) ?? [];

      await run("sh", ["-c", command], { cwd: member });

      await expect(versionOf("@me/pad")).resolves.toBe("1.0.0");
      expect(await read("package.json")).toEqual({ ...top, ...ADDED });
    });
  });

  const LOCKS: Record<string, string> = {
    pnpm: "lockfileVersion: '9.0'\n",
    npm: '{ "lockfileVersion": 3, "packages": {} }',
    bun: '{ "lockfileVersion": 1, "workspaces": { "": {} }, "packages": {} }',
    yarn: "",
  };
  const FILES: Record<string, string> = {
    pnpm: "pnpm-lock.yaml",
    npm: "package-lock.json",
    bun: "bun.lock",
    yarn: "yarn.lock",
  };

  /** A game with the lock file of `manager`, below a kit whose plugin is not there. */
  async function startApart(manager: string, own = {}, above = {}) {
    // npm, bun and yarn 1 go in the root of a workspace that lists the game, not in one of pnpm.
    const isOfPnpm = ["npm", "bun", "yarn"].includes(manager) && !("workspaces" in above);
    const { workspaces, ...top } = { ...TOP, ...KIT, ...above };
    const root = isOfPnpm ? top : { ...top, workspaces };
    const member = await startMember(isOfPnpm ? "pnpm without peers" : "npm", root, own, CONFIG);
    await fs.rm(path.join(game, "node_modules/@me/pad"), { recursive: true, force: true });
    if (manager === "pnpm") await write("games/one/pnpm-workspace.yaml", "");
    if (manager === "yarn 4") await writeYarn4(member, npm.url);
    else await write(`games/one/${FILES[manager]}`, LOCKS[manager] ?? "");
    return member;
  }

  const IN_PEERS = { peerDependencies: { "@me/kit": "^1.0.0" } };
  const PEER_2 = { type: "module", ...KIT, peerDependencies: { "@me/pad": ">=1.0.0" } };
  const BOTH = ["gwen add", "the commands of gwen doctor"];
  interface Apart {
    manager: string;
    what: string;
    /** What the `package.json` of the game has, and the one of the root. */
    own?: object;
    above?: object;
    /** Packages that are there already, by folder. */
    there?: Record<string, FixturePackage>;
    /** The package that `gwen add` gets. */
    name?: string;
    ways?: string[];
  }
  const games: Apart[] = [
    ...["yarn 4", "pnpm", "npm", "bun", "yarn"].map((manager) => ({
      manager,
      what: "a game apart",
    })),
    { manager: "yarn 4", own: IN_PEERS, what: "a game apart that lists the kit as a peer" },
    ...["npm", "bun", "yarn"].map((manager) => ({
      manager,
      above: { workspaces: ["apps/*"] },
      what: "a game apart, out of the workspace",
      ways: ["gwen add"],
    })),
    {
      manager: "yarn 4",
      own: { dependencies: peerDependencies },
      there: { "games/one/node_modules/@me/pad": PAD },
      what: "a game apart with the plugin",
      name: "@me/kit",
    },
    {
      manager: "yarn 4",
      own: KIT,
      above: { dependencies: { "@me/pad": "2.0.0" }, peerDependencies: {} },
      there: {
        "games/one/node_modules/@me/kit": WITH_PAD,
        "games/one/node_modules/@me/pad": PAD_2,
      },
      what: "a game apart, the root lists 2.0.0",
      ways: ["the commands of gwen doctor"],
    },
    {
      manager: "yarn 4",
      own: KIT,
      above: { dependencies: { "@me/pad": "2.0.0" }, peerDependencies: {} },
      there: {
        // npm refuses to install the root below such a game.
        "games/one": { name: "one", version: "1.0.0", manifest: PEER_2, files: {} },
        "games/one/node_modules/@me/kit": WITH_PAD,
        "games/one/node_modules/@me/pad": PAD_2,
      },
      what: "a game apart, its peer is 2.0.0",
      ways: ["the commands of gwen doctor"],
    },
    {
      manager: "yarn 4",
      own: { dependencies: peerDependencies },
      above: { dependencies: { "@me/kit": "1.1.0" } },
      there: { "games/one/node_modules/@me/pad": PAD },
      what: "a game apart with an optional one",
      name: "@me/kit",
    },
    {
      manager: "yarn 4",
      above: { dependencies: { ...KIT.dependencies, ...peerDependencies }, peerDependencies: {} },
      what: "a game apart, the plugin in the root",
    },
  ];
  const APART = games.flatMap(
    ({ own = {}, above = {}, there = {}, name = "@me/pad", ways = BOTH, ...each }) =>
      ways.map((by) => ({ ...each, own, above, there, name, by })),
  );

  it.each(APART)("$manager, $what: loads after $by", async (each) => {
    if (isOut(each.manager)) return;
    const member = await startApart(each.manager, each.own, each.above);
    const there = Object.entries(each.there);
    for (const [folder, pkg] of there) await writePackage(path.join(game, folder), pkg);

    const { out, error } = await (each.by === "gwen add"
      ? runGwen(member, "add", each.name)
      : runGwen(member, "doctor"));
    if (each.by !== "gwen add") {
      for (const [, command = ""] of (out + error).matchAll(/^ {6}(\S.*)$/gm)) {
        await run("sh", ["-c", command], { cwd: member });
      }
    }

    const after = await runGwen(member, "doctor");
    expect(after.out + after.error).toContain("✓ packages of the modules: 2 module(s) checked");
    expect(out + error).not.toContain("Write version");
    if (there.length === 0) expect(out + error).toContain("@me/kit is only in ");
    const { dependencies, devDependencies } = await read("games/one/package.json");
    // npm writes "^1.0.0".
    expect({ ...dependencies, ...devDependencies }).toHaveProperty(["@me/kit"]);
    expect({ ...dependencies, ...devDependencies }).toHaveProperty(["@me/pad"]);
  });

  it.skipIf(isOut("yarn"))(
    "a game apart, its kit comes from a path: both commands fail",
    async () => {
      const member = await startApart("yarn 4", { dependencies: peerDependencies });
      await writePackage(path.join(member, "node_modules/@me/pad"), PAD);
      await write(
        "package.json",
        JSON.stringify({ dependencies: { "@me/kit": "file:./kit.tgz" }, workspaces: ["games/*"] }),
      );

      const added = await runGwen(member, "add", "@me/kit");
      const { code, error } = await runGwen(member, "doctor");

      expect([added.code, code]).toEqual([1, 1]);
      expect(added.out).toContain("Write it in ");
      expect(error).toContain("Write it in ");
      expect(error).not.toContain("To repair, run:");
    },
  );

  it.skipIf(isOut("yarn"))(
    "a game apart, its kit never loads the plugin: nothing to repair",
    async () => {
      const above = { dependencies: { "@me/kit": "1.2.0" } };
      const member = await startApart("yarn 4", { dependencies: peerDependencies }, above);
      await writePackage(path.join(member, "node_modules/@me/pad"), PAD);

      const { out, error } = await runGwen(member, "doctor");

      expect(out + error).toContain("✓ packages of the modules: 1 module(s) checked");
    },
  );

  it.skipIf(isOut("yarn"))(
    "a game with its own lock file: an install that gives the kit nothing leaves it above",
    async () => {
      const member = await startApart("yarn 4");

      expect((await runGwen(member, "add", "@me/other")).code).toBe(0);

      expect((await read("games/one/package.json")).dependencies).toEqual({
        "@me/other": "^2.0.0",
      });
    },
  );
});
