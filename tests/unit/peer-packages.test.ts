/** The folder where a package that only `peerDependencies` list is installed. */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { peerFolder } from "../../src/core/peer-packages.js";

let top: string;
let game: string;

beforeEach(async () => {
  top = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gwen-peers-")));
  game = path.join(top, "games/one");
  await fs.mkdir(game, { recursive: true });
});

afterEach(() => fs.rm(top, { recursive: true, force: true }));

const PEER = { peerDependencies: { "@me/pad": "^1.0.0" } };
const OPTIONAL = { ...PEER, peerDependenciesMeta: { "@me/pad": { optional: true } } };
const DEV = { devDependencies: { "@me/pad": "^1.0.0" } };
const AT_ROOT = ["yarn.lock"];

describe("peerFolder", () => {
  it.each([
    { what: "the root lists it", root: PEER, own: {}, locks: AT_ROOT, folder: "root" },
    { what: "the game lists it", root: {}, own: PEER, locks: AT_ROOT, folder: "game" },
    { what: "the two list it", root: PEER, own: PEER, locks: AT_ROOT, folder: "game" },
    {
      what: "the game is apart",
      root: PEER,
      own: {},
      folder: "game",
      locks: ["games/one/yarn.lock"],
    },
    {
      what: "the game is apart, and the root installs it",
      // yarn 1 installs in the root of a workspace that lists the game.
      root: { workspaces: ["apps/*"], dependencies: PEER.peerDependencies },
      own: PEER,
      locks: ["games/one/yarn.lock"],
      folder: "game",
    },
    {
      what: "the game is apart, below another package manager",
      root: PEER,
      own: {},
      folder: "game",
      locks: ["package-lock.json", "games/one/yarn.lock"],
    },
    { what: "the root installs it", root: { ...PEER, ...DEV }, own: {}, locks: AT_ROOT },
    { what: "the game installs it", root: PEER, own: DEV, locks: AT_ROOT },
    { what: "npm installs it", root: PEER, own: {}, locks: ["package-lock.json"] },
    {
      what: "npm leaves out an optional one",
      root: OPTIONAL,
      own: {},
      locks: ["package-lock.json"],
      folder: "root",
    },
    { what: "bun does too", root: {}, own: OPTIONAL, locks: ["bun.lock"], folder: "game" },
    {
      what: "npm installs it, the root requires it",
      root: PEER,
      own: OPTIONAL,
      locks: ["package-lock.json"],
    },
    {
      what: "npm installs it, the game requires it",
      root: OPTIONAL,
      own: PEER,
      locks: ["package-lock.json"],
    },
    {
      what: "npm installs an optional one",
      root: OPTIONAL,
      own: DEV,
      locks: ["package-lock.json"],
    },
    { what: "none lists it", root: {}, own: {}, locks: AT_ROOT },
  ])("$what: $folder", async ({ root, own, locks, folder }) => {
    const manifest = JSON.stringify({ workspaces: ["games/*"], ...root });
    await fs.writeFile(path.join(top, "package.json"), manifest);
    await fs.writeFile(path.join(game, "package.json"), JSON.stringify(own));
    for (const lock of locks) await fs.writeFile(path.join(top, lock), "");

    const found = await peerFolder("@me/pad", "not-installed", game);

    expect(found).toBe(folder && { root: top, game }[folder]);
  });
});
