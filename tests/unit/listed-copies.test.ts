/** Which copies of the game are the choice of its author, and which ones an install changed. */

import path from "node:path";
import { describe, expect, it } from "vitest";
import { isChanged } from "../../src/core/listed-copies.js";
import { namesCopy } from "../../src/core/npm-peers.js";

const at = (version: string, ...folders: string[]) => ({
  version,
  dir: path.join(path.sep, "game", ...folders),
});

describe("isChanged", () => {
  const installed = at("1.0.0", "node_modules", "pad");
  it.each([
    { what: "the same copy", before: installed, after: installed, changed: false },
    {
      what: "another version",
      before: installed,
      after: at("1.1.0", "node_modules", "pad"),
      changed: true,
    },
    {
      what: "a folder of the author, then one of node_modules",
      before: at("1.0.0", "pad"),
      after: installed,
      changed: true,
    },
    {
      what: "node_modules, then a folder",
      before: installed,
      after: at("1.0.0", "pad"),
      changed: true,
    },
    {
      what: "two folders of the author",
      before: at("1.0.0", "pad"),
      after: at("1.0.0", "pad-2"),
      changed: true,
    },
    {
      what: "another name of the folder of pnpm",
      before: at("1.0.0", "node_modules", ".pnpm", "pad@1.0.0", "node_modules", "pad"),
      after: at("1.0.0", "node_modules", ".pnpm", "pad@1.0.0_kit@1.0.0", "node_modules", "pad"),
      changed: false,
    },
  ])("$what: $changed", ({ before, after, changed }) => {
    expect(isChanged(before, after)).toBe(changed);
  });
});

describe("namesCopy", () => {
  it.each([
    "file:../pad",
    "link:../pad",
    "workspace:*",
    "../pad",
    "me/pad",
    "git+ssh://git@example.com/pad.git",
    "https://example.com/pad.tgz",
    "integration",
    "next",
    "vnext",
  ])("%s is a choice", (listed) => expect(namesCopy(listed)).toBe(true));

  it.each([
    "latest",
    "npm:@me/other@^1.0.0",
    "catalog:",
    "catalog:next",
    "",
    "*",
    "x",
    "X.1",
    "1",
    "v1.0.0",
    "1.0.0-beta.1",
    "^1.0.0 || ~2.1.0",
    ">=1.0.0 <2.0.0",
    "1.0.0 - 2.0.0",
  ])("%s is not", (listed) => expect(namesCopy(listed)).toBe(false));
});
