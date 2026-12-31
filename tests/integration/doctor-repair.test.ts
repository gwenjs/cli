/**
 * The commands that `gwen doctor` gives to repair the packages of a game: the real ones, run with each
 * package manager.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KIT, list, pack, PAD, PAD_2, PASSED } from "../module-packages.js";
import {
  assertNoLinkOut,
  serveNpmPackage,
  writeYarn4,
  type FixturePackage,
} from "../npm-registry.js";
import { isAbsent, useCaches } from "../package-managers.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));

let registry: string;
let game: string;
/** What the tests with a real package manager leave: a folder, a registry. */
let leftovers: (() => Promise<void>)[] = [];

beforeEach(async () => {
  registry = await useRegistry({ modules: [] });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await releaseRegistry(registry);
  await fs.rm(game, { recursive: true, force: true });
  for (const clean of leftovers) await clean();
  leftovers = [];
});

const doctor = async () => {
  const { code, out, error } = await runGwen(game, "doctor");
  return { code, said: out + error };
};

const run = promisify(execFile);
/** With one pattern only, pnpm does not ask if the root is the right place. */
const PATTERNS = ["packages/*", "apps/*"];

/** Makes `game`, installs it with `manager`, and gives the folder of its caches. */
async function install(manager: string, packages: FixturePackage[], files: Record<string, string>) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-doctor-"));
  leftovers.push(() => fs.rm(work, { recursive: true, force: true }));
  await fs.mkdir(GENERATED, { recursive: true });
  game = await fs.mkdtemp(path.join(GENERATED, "doctor-"));
  const npm = await serveNpmPackage(work, ...packages);
  leftovers.push(() => npm.close());
  useCaches(work);
  const workspace = `packages: ${JSON.stringify(PATTERNS)}\nautoInstallPeers: false\n`;
  const all = {
    ".npmrc": `@me:registry=${npm.url}\n`,
    ...(manager === "pnpm" ? { "pnpm-workspace.yaml": workspace } : {}),
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    await fs.mkdir(path.dirname(path.join(game, name)), { recursive: true });
    await fs.writeFile(path.join(game, name), text);
  }
  if (manager === "yarn 4") await writeYarn4(game, npm.url);
  // The game of an author who made npm accept it.
  const env = {
    ...process.env,
    npm_config_legacy_peer_deps: "true",
    YARN_ENABLE_IMMUTABLE_INSTALLS: "false",
  };
  await run(manager.split(" ")[0] ?? "", ["install"], { cwd: game, env });
  await assertNoLinkOut(game);
}

const commandsOf = (said: string) =>
  [...said.matchAll(/^ {6}(\S.*)$/gm)].map(([, command]) => command);

describe("the commands of gwen doctor", { timeout: 90_000 }, () => {
  const MANAGERS = ["npm", "pnpm", "yarn", "bun"];

  const games = MANAGERS.flatMap((manager) => [
    { manager, game: "the game", root: {} },
    // pnpm has its own file for the list.
    ...(manager === "pnpm" ? [] : [{ manager, game: "a root", root: { workspaces: PATTERNS } }]),
  ]);
  it.each(games)("repair $game with $manager", async ({ manager, root }) => {
    if (isAbsent(manager)) return;
    const own = { dependencies: { "@me/two": "1.0.0" } };
    const packages = [
      ...[PAD, PAD_2, KIT, pack("@me/two"), pack("@me/two", {}, {}, "1.1.0")],
      ...[pack("@me/twin", { "@me/two": "^1.0.0" }, own), pack("@me/gone")],
      ...[pack("@me/late", { "@me/miss": "^1.0.0", "@me/lost": "^1.0.0" })],
      ...[pack("@me/miss"), pack("@me/lost")],
    ];
    const modules = { "@me/kit": "1.0.0", "@me/late": "1.0.0", "@me/twin": "1.0.0" };
    // Out of range, in two copies, listed and then gone. The late kit misses one that is not listed.
    const plugins = { "@me/pad": "2.0.0", "@me/two": "1.1.0", "@me/lost": "1.0.0" };
    const dependencies = { ...modules, ...plugins };
    await install(manager, packages, {
      "package.json": JSON.stringify({ type: "module", private: true, dependencies, ...root }),
      "gwen.config.ts": list(...Object.keys(modules), "@me/gone"),
    });
    await fs.rm(path.join(game, "node_modules/@me/miss"), { recursive: true, force: true });
    await fs.rm(path.join(game, "node_modules/@me/lost"), { recursive: true });

    const before = await doctor();
    const commands = commandsOf(before.said);
    expect(before.code).toBe(1);
    expect(commands).toHaveLength(3);
    // The two others give the copy of the game to the kit.
    if (manager === "npm" || manager === "bun") expect(before.said).toContain("two copies");

    for (const command of commands) {
      const added = /^gwen add (.+)$/.exec(command)?.[1];
      if (added === undefined) await run("sh", ["-c", command], { cwd: game });
      else await runGwen(game, "add", added, "--yes");
    }
    const after = await doctor();
    expect(after.said).toContain(`${PASSED}8 module(s) checked`);
    expect(after.code).toBe(0);
  });

  const inPeers = ["npm", "pnpm", "pnpm by default", "yarn", "yarn 4", "bun"].flatMap((manager) => [
    { manager, listed: "^1.0.0" },
    // npm refuses a game that asks for one version, with a kit that asks for another one.
    ...(manager === "npm" ? [] : [{ manager, listed: "2.0.0" }]),
  ]);
  it.each(inPeers)("repair, with $manager, a peer of the game in $listed", async (each) => {
    const [manager = ""] = each.manager.split(" ");
    if (isAbsent(manager)) return;
    const peerDependencies = { "@me/pad": each.listed };
    const own = { dependencies: { "@me/kit": "1.0.0" }, peerDependencies };
    const byDefault = { "pnpm-workspace.yaml": "packages: ['packages/*']\n" };
    await install(each.manager, [PAD, PAD_2, KIT], {
      ...(each.manager === "pnpm by default" ? byDefault : {}),
      "package.json": JSON.stringify({ name: "game", type: "module", private: true, ...own }),
      "gwen.config.ts": list("@me/kit"),
    });

    let last = await doctor();
    // The version of the game first, then the one of the kit.
    const turns = each.listed === "^1.0.0" ? 1 : 2;
    for (let turn = 0; turn < turns && last.code !== 0; turn += 1) {
      for (const command of commandsOf(last.said)) await run("sh", ["-c", command], { cwd: game });
      last = await doctor();
    }
    expect(last.said).toContain(`${PASSED}2 module(s) checked`);
    // The repair is in the files of the game: the next install keeps it.
    const next = run(manager, ["install"], { cwd: game });
    expect(await next.then(() => "kept", String)).toBe("kept");
    expect((await doctor()).code).toBe(0);
  });

  const WITH_PEERS = ["pnpm", "yarn", "yarn 4"];
  const above = WITH_PEERS.flatMap((manager) => [
    { manager, by: "game", root: {}, member: { "@me/kit": "1.0.0" } },
    { manager, by: "root", root: { "@me/kit": "1.0.0" }, member: {} },
  ]);
  it.each(above)(
    "repair, with $manager, a peer of the root, for a kit of the $by",
    async (each) => {
      if (isAbsent(each.manager.split(" ")[0] ?? "")) return;
      const root = { name: "root", private: true, workspaces: PATTERNS, dependencies: each.root };
      const member = { name: "game", version: "1.0.0", type: "module", dependencies: each.member };
      await install(each.manager, [PAD, KIT], {
        "package.json": JSON.stringify({ ...root, peerDependencies: { "@me/pad": "^1.0.0" } }),
        "packages/game/package.json": JSON.stringify(member),
        "packages/game/gwen.config.ts": list("@me/kit"),
      });
      const cwd = path.join(game, "packages/game");
      const before = await runGwen(cwd, "doctor");
      expect(before.error).toContain("@me/pad is not installed");

      for (const command of commandsOf(before.error)) await run("sh", ["-c", command], { cwd });
      const { out, error } = await runGwen(cwd, "doctor");
      expect(out + error).toContain(`${PASSED}2 module(s) checked`);
    },
  );

  it.each(WITH_PEERS)("repair, with %s, a peer that the workspace installs", async (manager) => {
    if (isAbsent(manager.split(" ")[0] ?? "")) return;
    const root = { name: "root", private: true, workspaces: ["packages/*"] };
    const dependencies = { "@me/kit": "1.0.0", "@me/pad": "1.0.0" };
    const member = { name: "game", version: "1.0.0", type: "module" };
    const own = { ...member, peerDependencies: { "@me/pad": "^1.0.0" } };
    await install(manager, [PAD, pack("@me/pad", {}, {}, "1.1.0"), KIT], {
      "package.json": JSON.stringify({ ...root, dependencies }),
      "packages/game/package.json": JSON.stringify(own),
      "packages/game/gwen.config.ts": list("@me/kit"),
    });
    await fs.rm(path.join(game, "node_modules/@me/pad"), { recursive: true });
    const cwd = path.join(game, "packages/game");
    const before = await runGwen(cwd, "doctor");
    expect(before.error).toContain("@me/pad is not installed");

    for (const command of commandsOf(before.error)) await run("sh", ["-c", command], { cwd });
    expect((await runGwen(cwd, "doctor")).out).toContain(`${PASSED}2 module(s) checked`);
    // With the plugin in there too, the next install of the workspace gives two copies.
    expect(JSON.parse(await fs.readFile(path.join(cwd, "package.json"), "utf8"))).toEqual(own);
  });

  it("repair, with yarn 4, a peer of the game that is a dependency too", async () => {
    if (isAbsent("yarn")) return;
    const own = { peerDependencies: { "@me/pad": "^1.0.0" }, type: "module" };
    const write = (pad: string) =>
      JSON.stringify({ ...own, dependencies: { "@me/kit": "1.0.0", "@me/pad": pad } });
    const files = { "package.json": write("2.0.0"), "gwen.config.ts": list("@me/kit") };
    await install("yarn 4", [PAD, PAD_2, KIT], files);
    const { said } = await doctor();
    expect(said).toContain(`Write version "^1.0.0" of @me/pad in ${game}/package.json first\n`);

    await fs.writeFile(path.join(game, "package.json"), write("^1.0.0"));
    for (const command of commandsOf(said)) await run("sh", ["-c", command], { cwd: game });
    expect((await doctor()).code).toBe(0);
  });

  const inBoth = MANAGERS.flatMap((manager) => [
    { manager, by: "the workspace", own: false },
    { manager, by: "the workspace and the game", own: true },
  ]);
  it.each(inBoth)("repair, with $manager, a plugin listed by $by", async ({ manager, own }) => {
    if (isAbsent(manager)) return;
    const files = (pad: string) => ({
      "package.json": JSON.stringify({
        ...{ name: "root", private: true, workspaces: ["packages/*"] },
        dependencies: { "@me/kit": "1.0.0", "@me/pad": pad },
      }),
      "packages/game/package.json": JSON.stringify({
        ...{ name: "game", version: "1.0.0", type: "module" },
        dependencies: own ? { "@me/pad": pad } : {},
      }),
    });
    const config = { "packages/game/gwen.config.ts": list("@me/kit") };
    await install(manager, [PAD, PAD_2, KIT], { ...files("2.0.0"), ...config });
    const root = await fs.realpath(game);
    const cwd = path.join(root, "packages/game");
    const before = await runGwen(cwd, "doctor");
    const named = [...(own ? [`${cwd}/package.json`] : []), `${root}/package.json`];
    expect(before.error).toContain(
      `@me/kit asks for ^1.0.0. Write version "^1.0.0" of @me/pad in ${named.join(" and in ")} first\n`,
    );

    for (const [name, text] of Object.entries(files("^1.0.0"))) {
      await fs.writeFile(path.join(root, name), text);
    }
    const commands = commandsOf(before.error);
    expect(commands).toEqual([expect.not.stringContaining("@me/pad")]);
    await run("sh", ["-c", commands[0]], { cwd });
    const after = await runGwen(cwd, "doctor");
    expect(after.out).toContain(`${PASSED}2 module(s) checked`);
    expect(after.code).toBe(0);

    for (const folder of [root, cwd]) {
      await fs.rm(path.join(folder, "node_modules/@me/pad"), { recursive: true, force: true });
    }
    const gone = await runGwen(cwd, "doctor");
    expect(gone.error).toContain("@me/pad is not installed, @me/kit asks for ^1.0.0\n");
  });
});
