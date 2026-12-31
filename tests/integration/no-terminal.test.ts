/**
 * A command that has a question and no terminal to ask it in: a CI job, a script, an agent. The
 * real command runs in its own process, with a closed input and with one that never answers.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ExitCode } from "../../src/utils/constants.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

const BIN = fileURLToPath(new URL("../../bin.js", import.meta.url));

let cwd: string;
let registry: string;

beforeEach(async () => {
  cwd = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-no-terminal-"));
  registry = await useRegistry({
    presets: [
      { name: "default", modules: [] },
      { name: "kit", modules: [], template: { npm: "@fixture/kit", version: "^0.1.0" } },
    ],
    modules: [entry("input", { npm: "@gwenjs/input", provides: ["input"], version: "^0.1.0" })],
  });
});

afterEach(async () => {
  await releaseRegistry(registry);
  await fs.rm(cwd, { recursive: true, force: true });
});

/** Runs `gwen` to its end. Gives its exit code, its error on one line, and what it wrote. */
async function gwen(args: string[], stdin: "ignore" | "pipe" = "ignore") {
  const child = spawn(process.execPath, [BIN, ...args], {
    cwd,
    env: { ...process.env, GWEN_CLI_FORCE_JITI: "1", NO_COLOR: "1", COLUMNS: "1000" },
    stdio: [stdin, "ignore", "pipe"],
    timeout: 20_000, // A command that waits for an answer is stopped.
  });
  if (child.stderr === null) throw new Error("no stderr to read");
  const [error] = await Promise.all([text(child.stderr), once(child, "close")]);
  return {
    code: child.exitCode,
    error: error.replace(/\s+/g, " ").trim(),
    files: await fs.readdir(cwd),
  };
}

const PACKAGE_EXAMPLE = "gwen scaffold package my-plugin --no-renderer --no-with-ci --no-with-docs";
const INIT_EXAMPLE = 'gwen init my-game --modules "@gwenjs/input"';
const PRESET_EXAMPLE = 'gwen init my-game --preset default --modules "@gwenjs/input"';

describe.each(["ignore", "pipe"] as const)("without a terminal (stdin: %s)", (stdin) => {
  it.each([
    {
      command: "scaffold package",
      missing:
        "<name>, --renderer or --no-renderer, --with-ci or --no-with-ci, --with-docs or --no-with-docs",
      example: PACKAGE_EXAMPLE,
    },
    {
      command: "scaffold package my-pkg --renderer --with-ci",
      missing: "--with-docs or --no-with-docs",
      example: PACKAGE_EXAMPLE,
    },
    { command: "init", missing: "<name>, --modules <list>", example: INIT_EXAMPLE },
    { command: "init my-game", missing: "--modules <list>", example: INIT_EXAMPLE },
    { command: "init --preset kit", missing: "<name>", example: "gwen init my-game --preset kit" },
    {
      command: "init my-game --preset default",
      missing: "--modules <list>",
      example: PRESET_EXAMPLE,
    },
  ])(
    "gwen $command names what is missing, gives an example, and writes nothing",
    async ({ command, missing, example }) => {
      const { code, error, files } = await gwen(command.split(" "), stdin);
      expect(error).toContain(`no terminal to ask in. Missing: ${missing}. Example: ${example}`);
      expect(error.endsWith(example)).toBe(true);
      expect(code).toBe(ExitCode.ERROR_VALIDATION);
      expect(files).toEqual([]);
    },
    30_000,
  );

  it.each([
    { example: PACKAGE_EXAMPLE, written: "my-plugin", holds: '"name": "my-plugin"' },
    { example: INIT_EXAMPLE, written: "my-game", holds: '"@gwenjs/input": "^0.1.0"' },
    { example: PRESET_EXAMPLE, written: "my-game", holds: '"@gwenjs/input": "^0.1.0"' },
  ])(
    "$example works",
    async ({ example, written, holds }) => {
      const args = example.replaceAll('"', "").split(" ").slice(1);
      const { code, files } = await gwen(args, stdin);
      expect(code).toBe(0);
      expect(files).toEqual([written]);
      expect(await fs.readFile(path.join(cwd, written, "package.json"), "utf8")).toContain(holds);
    },
    30_000,
  );
});
