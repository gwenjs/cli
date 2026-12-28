/**
 * A package made by `gwen scaffold package` passes its own scripts, from the first install: the
 * real command writes it, and the real pnpm installs it from the registry of the stack.
 */

import { execFile, type ExecFileException } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inStack, stack } from "../stack-registry.js";

const CLI = fileURLToPath(new URL("../..", import.meta.url));

/** A command that is still there after this time is stopped, before Vitest gives up. */
const COMMAND_TIMEOUT = 60_000;

let root: string;

/** Tests that share one folder: `prepare` writes in it, and it goes with the last of them. */
function inOneFolder(prepare: () => Promise<void>): void {
  beforeAll(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gwen-scaffold-scripts-")));
    await prepare();
  }, 5 * COMMAND_TIMEOUT);

  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
}

/** The environment of a terminal: Vitest marks its own, and the tests of the package run in it. */
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST"))),
  NODE_ENV: undefined,
  NO_COLOR: "1",
  FORCE_COLOR: undefined,
  GWEN_CLI_FORCE_JITI: "1", // The sources of the command, not a build of them.
};

/** Runs a command to its end. Gives its exit code, `null` if it was stopped, and all it printed. */
const run = (cwd: string, command: string, ...args: string[]) =>
  new Promise<{ code: ExecFileException["code"] | 0; output: string }>((resolve) => {
    execFile(command, args, { cwd, env, timeout: COMMAND_TIMEOUT }, (error, stdout, stderr) =>
      resolve({ code: error === null ? 0 : (error.code ?? null), output: stdout + stderr }),
    );
  });

/** Scaffolds `my-pkg` with the real command. */
const scaffold = (kind: string) => {
  const flags = [kind, "--no-with-ci", "--no-with-docs"];
  return run(
    root,
    process.execPath,
    path.join(CLI, "bin.js"),
    "scaffold",
    "package",
    "my-pkg",
    ...flags,
  );
};

/** The version of every `@gwenjs` package of the stack. */
async function stackVersion(): Promise<string> {
  const file = path.join(CLI, "node_modules/@gwenjs/core/package.json");
  return JSON.parse(await fs.readFile(file, "utf8")).version;
}

/** Runs a pnpm command that the tests need, in the package. */
async function succeed(pkg: string, ...args: string[]): Promise<void> {
  const { code, output } = await run(pkg, "pnpm", ...args);
  if (code !== 0) throw new Error(output);
}

/** Installs the package. No registry has the pinned `@gwenjs` versions yet: the stack gives its own. */
async function install(pkg: string): Promise<void> {
  const file = path.join(pkg, "package.json");
  const pins = /("@gwenjs\/[\w-]+": ")\d[^"]*/g;
  const manifest = await fs.readFile(file, "utf8");
  await fs.writeFile(file, manifest.replace(pins, `$1${await stackVersion()}`));
  await fs.writeFile(path.join(pkg, ".npmrc"), `@gwenjs:registry=${stack}\n`);
  await succeed(pkg, "install", "--no-frozen-lockfile");
}

describe.runIf(inStack).each([
  { type: "renderer", flag: "--renderer" },
  { type: "standard", flag: "--no-renderer" },
])("a scaffolded $type package, installed from the registry of the stack", ({ flag }) => {
  inOneFolder(async () => {
    await scaffold(flag);
    await install(path.join(root, "my-pkg"));
    await succeed(path.join(root, "my-pkg"), "build");
  });

  it(
    "passes its own `pnpm test` after `pnpm build`",
    async () => {
      const { code, output } = await run(path.join(root, "my-pkg"), "pnpm", "test");
      expect(code, output).toBe(0);
      expect(output).toMatch(/Test Files +2 passed \(2\)/);
    },
    2 * COMMAND_TIMEOUT,
  );

  it(
    "passes `gwen-conformance check --profile plugin`",
    async () => {
      const check = ["exec", "gwen-conformance", "check", "--profile", "plugin"];
      const { code, output } = await run(path.join(root, "my-pkg"), "pnpm", ...check);
      expect(code, output).toBe(0);
    },
    2 * COMMAND_TIMEOUT,
  );
});

describe("gwen scaffold package --renderer", () => {
  let printed = "";
  inOneFolder(async () => {
    printed = (await scaffold("--renderer")).output;
  });

  it("says to build before the tests, which load the built package", () => {
    const steps = printed.match(/pnpm (install|build|test)/g);
    expect(steps).toEqual(["pnpm install", "pnpm build", "pnpm test"]);
  });
});
