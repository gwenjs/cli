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
import { ExitCode } from "../../src/utils/constants.js";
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

/** The marks of Vitest and of a coding agent: a tool prints less for an agent. */
const MARKS = /^(VITEST|CLAUDE|AI_AGENT)/;

/** The environment of a person at a terminal, on every machine: the tests of the package run in it. */
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !MARKS.test(key))),
  NODE_ENV: undefined,
  NO_COLOR: "1",
  FORCE_COLOR: undefined,
  GWEN_CLI_FORCE_JITI: "1", // The sources of the command, not a build of them.
};

/** Runs a command to its end. Gives its exit code, `null` if it was stopped, and all it printed. */
const run = (cwd: string, command: string, ...args: string[]) =>
  new Promise<{ code: ExecFileException["code"] | null; output: string }>((resolve) => {
    execFile(command, args, { cwd, env, timeout: COMMAND_TIMEOUT }, (error, stdout, stderr) =>
      resolve({ code: error === null ? 0 : (error.code ?? null), output: stdout + stderr }),
    );
  });

/** Scaffolds a package with the real command. */
const scaffold = (kind: string, name = "my-pkg", ...more: string[]) => {
  const flags = [kind, "--with-ci", "--with-docs", ...more];
  return run(
    root,
    process.execPath,
    path.join(CLI, "bin.js"),
    "scaffold",
    "package",
    name,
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

/** The scripts that end by themselves and change nothing: all but a server, a watch, and `format`. */
async function checksOf(pkg: string): Promise<string[]> {
  const { scripts } = JSON.parse(await fs.readFile(path.join(pkg, "package.json"), "utf8"));
  const others = ["dev", "docs:dev", "docs:preview", "format"];
  return Object.keys(scripts).filter((script) => !others.includes(script));
}

/** Each kind, under a name of one word, with a hyphen, and long in a scope. */
const PACKAGES = [
  { name: "audio", scope: [] },
  { name: "my-pkg", scope: [] },
  { name: "a-rather-long-name-for-a-package", scope: ["--scope", "some-organisation"] },
].flatMap((named) => [
  { ...named, type: "renderer", flag: "--renderer" },
  { ...named, type: "standard", flag: "--no-renderer" },
]);

describe.runIf(inStack).each(PACKAGES)(
  "a scaffolded $type package named $name, installed from the registry of the stack",
  ({ name, scope, flag }) => {
    let pkg = "";
    inOneFolder(async () => {
      pkg = path.join(root, name);
      await scaffold(flag, name, ...scope);
      await install(pkg);
      await succeed(pkg, "build");
    });

    it(
      "passes its own `pnpm test` after `pnpm build`",
      async () => {
        const { code, output } = await run(pkg, "pnpm", "test");
        expect(code, output).toBe(0);
        expect(output).toMatch(/Test Files +2 passed \(2\)/);
      },
      2 * COMMAND_TIMEOUT,
    );

    it(
      "passes each of its scripts, with no `format` before and no lint warning",
      async () => {
        const checks = await checksOf(pkg);
        expect(checks).toEqual(
          expect.arrayContaining([
            "build",
            "test",
            "typecheck",
            "lint",
            "format:check",
            "docs:build",
          ]),
        );
        const failed: string[] = [];
        for (const script of checks) {
          const strict = script === "lint" ? ["--deny-warnings"] : [];
          const { code, output } = await run(pkg, "pnpm", script, ...strict);
          if (code !== 0) failed.push(`${script}: ${output}`);
        }
        expect(failed).toEqual([]);
      },
      8 * COMMAND_TIMEOUT,
    );

    it(
      "passes `gwen-conformance check --profile plugin`",
      async () => {
        const check = ["exec", "gwen-conformance", "check", "--profile", "plugin"];
        const { code, output } = await run(pkg, "pnpm", ...check);
        expect(code, output).toBe(0);
      },
      2 * COMMAND_TIMEOUT,
    );
  },
);

describe.each(PACKAGES)("the files of a new $type package named $name", ({ name, scope, flag }) => {
  inOneFolder(async () => {
    await scaffold(flag, name, ...scope);
  });

  // The tools of the CLI, on every machine. The tests above run those that the package installs.
  it(
    "are formatted and give no lint warning",
    async () => {
      const pkg = path.join(root, name);
      const bin = path.join(CLI, "node_modules/.bin");
      const format = await run(pkg, path.join(bin, "oxfmt"), "--check", "**/*.ts");
      expect(format.code, format.output).toBe(0);
      const lint = await run(pkg, path.join(bin, "oxlint"), "--deny-warnings", "src/");
      expect(lint.code, lint.output).toBe(0);
    },
    2 * COMMAND_TIMEOUT,
  );
});

describe("gwen scaffold package", () => {
  inOneFolder(async () => {});

  it.each(["2d-tools", "class"])(
    "says that the code for the name %s is not valid, and writes nothing",
    async (name) => {
      const { code, output } = await scaffold("--no-renderer", name);
      expect(code).toBe(ExitCode.ERROR_VALIDATION);
      expect(output).toContain(`[GWEN:scaffold:package] Could not write the package "${name}": `);
      expect(output).toContain("the code for this name is not valid");
      expect(output).not.toContain("    at ");
      expect(await fs.readdir(root)).toEqual([]);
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
