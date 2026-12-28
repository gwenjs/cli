/**
 * A package made by `gwen scaffold package` passes its own scripts, from the first install: the
 * real command writes it, and the real pnpm installs it from the registry of the stack.
 */

import { execFile, type ExecFileException } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inStack, stack } from "../stack-registry.js";

const CLI = fileURLToPath(new URL("../..", import.meta.url));

let root: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gwen-scaffold-scripts-")));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** The environment of a terminal: Vitest marks its own, and the tests of the package run in it. */
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST"))),
  NODE_ENV: undefined,
  NO_COLOR: "1",
  FORCE_COLOR: undefined,
  GWEN_CLI_FORCE_JITI: "1", // The sources of the command, not a build of them.
};

/** Runs a command to its end. Gives its exit code and all it printed. */
const run = (cwd: string, command: string, ...args: string[]) =>
  new Promise<{ code: ExecFileException["code"] | 0; output: string }>((resolve) => {
    execFile(command, args, { cwd, env }, (error, stdout, stderr) =>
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

/** Installs the package. No registry has the pinned `@gwenjs` versions yet: the stack gives its own. */
async function install(pkg: string): Promise<void> {
  const file = path.join(pkg, "package.json");
  const pins = /("@gwenjs\/[\w-]+": ")\d[^"]*/g;
  const manifest = await fs.readFile(file, "utf8");
  await fs.writeFile(file, manifest.replace(pins, `$1${await stackVersion()}`));
  await fs.writeFile(path.join(pkg, ".npmrc"), `@gwenjs:registry=${stack}\n`);
  const { code, output } = await run(pkg, "pnpm", "install", "--no-frozen-lockfile");
  if (code !== 0) throw new Error(output);
}

describe.runIf(inStack)("a scaffolded package, installed from the registry of the stack", () => {
  it.each(["--renderer", "--no-renderer"])(
    "passes its own `pnpm test` after `pnpm build`, then the conformance check (%s)",
    async (kind) => {
      await scaffold(kind);
      const pkg = path.join(root, "my-pkg");
      await install(pkg);
      const built = await run(pkg, "pnpm", "build");
      expect(built.code, built.output).toBe(0);
      const tested = await run(pkg, "pnpm", "test");
      expect(tested.code, tested.output).toBe(0);
      expect(tested.output).toMatch(/Test Files +2 passed \(2\)/);
      const checked = await run(pkg, "pnpm", "exec", "gwen-conformance", "check");
      expect(checked.code, checked.output).toBe(0);
    },
    180_000,
  );
});

describe("gwen scaffold package --renderer", () => {
  it("says to build before the tests, which load the built package", async () => {
    const { output } = await scaffold("--renderer");
    const steps = output.match(/pnpm (install|build|test)/g);
    expect(steps).toEqual(["pnpm install", "pnpm build", "pnpm test"]);
  });
});
