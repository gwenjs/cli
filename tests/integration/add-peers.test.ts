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
import {
  assertNoLinkOut,
  serveNpmPackage,
  writePackage,
  writeYarn4,
  type FixturePackage,
  type NpmRegistry,
} from "../npm-registry.js";
import { isAbsent, useCaches } from "../package-managers.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));
const run = promisify(execFile);

const module = (name: string, version: string, peers = {}, brings = "", more = {}) => ({
  name,
  version,
  manifest: {
    type: "module",
    exports: { "./module": "./module.js" },
    peerDependencies: peers,
    ...more,
  },
  files: {
    "module.js": `import { defineGwenModule } from "@gwenjs/kit/module";\n${brings && `import brought from "${brings}/module";\n`}export default defineGwenModule({ meta: { name: "${name}" }, ${brings && "modules: () => ({ pad: brought() }), "}setup() {} });\n`,
  },
});

const PAD = module("@me/pad", "1.0.0");
const PAD_2 = module("@me/pad", "2.0.0");
const WITH_PAD = module("@me/kit", "1.0.0", { "@me/pad": "^1.0.0" }, "@me/pad");
/** The same kit, with a slot for the plugin that the game can leave empty. */
const WITH_SLOT = module("@me/kit", "1.1.0", { "@me/pad": "^1.0.0" });
WITH_SLOT.files["module.js"] =
  `import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
const pad = async () => (await import("@me/pad/module")).default();
export default defineGwenModule({ meta: { name: "@me/kit" }, setup() {}, modules: () => ({ pad: optionalModule(pad, { package: "@me/pad" }) }) });\n`;
/** It asks for the plugin, and never loads it. */
const WITH_NONE = module("@me/kit", "1.2.0", { "@me/pad": "^1.0.0" });
const DUO = module("@me/duo", "1.0.0", { "@me/pad": "^1.0.0", "@me/other": "^1.0.0" });

/** Of a game: it lists `@me/pad` in its `peerDependencies`, and can do without it. */
const OPTIONAL = { peerDependenciesMeta: { "@me/pad": { optional: true } } };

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
    PAD,
    PAD_2,
    { ...WITH_SLOT, manifest: { ...WITH_SLOT.manifest, ...OPTIONAL } },
    WITH_NONE,
    WITH_PAD,
    module("@me/other", "1.0.0"),
    module("@me/other", "2.0.0"),
    DUO,
    module("@me/loose", "1.0.0", { "@me/pad": "^1.0.0" }, "", OPTIONAL),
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

/** The command that `gwen add` gives for the plugin of `@me/loose`. */
const TO_ADD = /works without @me\/pad\. To add it: (.+)/;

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
