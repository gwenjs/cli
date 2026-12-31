/** `gwen lint` and `gwen format`: which tool they run, and what they say when it does not run. */

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { format, lint } from "../../src";
import { runGwen } from "../run-gwen.js";
import { linkInstalledPackage, makeTmpDir } from "../utils.js";

const TOOLS = [
  { command: "lint", tool: "oxlint", core: lint },
  { command: "format", tool: "oxfmt", core: format },
];

const home = process.cwd();
let dir: string;
/** The only folder of the `PATH`. It has Node, which starts the real tools. */
let bin: string;

const write = (file: string, text: string) => fs.writeFileSync(path.join(dir, file), text);
const script = (file: string, text: string) =>
  fs.writeFileSync(file, `#!/bin/sh\n${text}\n`, { mode: 0o755 });

/** The real tool in `node_modules/.bin`, as a package manager puts it. */
function installTool(tool: string): string {
  linkInstalledPackage(dir, tool);
  const link = path.join(dir, "node_modules/.bin", tool);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(path.join("..", tool, "bin", tool), link);
  return link;
}

/** The tools print how long they took. */
const timeless = (text: string) => text.trim().replaceAll(/\d+ms/g, "0ms");

/** What the tool prints and its exit code, without gwen. */
const runAlone = (link: string, ...args: string[]) =>
  new Promise<{ out: string; code: number | null }>((resolve) => {
    const child = execFile(process.execPath, [link, ...args], { cwd: dir }, (_error, out) =>
      resolve({ out: timeless(out), code: child.exitCode }),
    );
  });

/** What the message gives to run, on one line. */
const installOf = ({ error = "" }: { error?: string }) =>
  error.split("To repair, run:")[1]?.trim().split(/\n */).join("; ");

beforeEach(() => {
  dir = fs.realpathSync(makeTmpDir());
  bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  fs.mkdirSync(path.join(dir, "src"));
  write("package.json", "{}");
  write("src/a.ts", "debugger;\nconst  a=1\n");
  process.chdir(dir);
  vi.stubEnv("PATH", bin);
});

afterEach(() => {
  vi.unstubAllEnvs();
  process.chdir(home);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("a tool that is not there", () => {
  it.each(TOOLS)(
    "gwen $command names $tool, gives its install and ends with 1",
    { timeout: 60_000 },
    async ({ command, tool }) => {
      const { code, out, error } = await runGwen(dir, command);

      expect(error).toContain(`[GWEN:${command}] ${tool} is not installed\n`);
      expect(error).toContain(`To repair, run:\n      npm install -D "${tool}"\n`);
      expect(out).toBe("");
      expect(code).toBe(1);
    },
  );

  it.each([
    { lock: "pnpm-lock.yaml", install: 'pnpm add -D "oxlint"' },
    { lock: "yarn.lock", install: 'yarn add -D "oxlint"' },
    { lock: "bun.lock", install: 'bun add -D "oxlint"' },
  ])("gives the install of the project that has $lock", async ({ lock, install }) => {
    write(lock, "");

    const result = await lint();

    expect(installOf(result)).toBe(install);
  });

  it("gives a plain install when the project lists the tool, to keep its version", async () => {
    write("pnpm-lock.yaml", "");
    write("package.json", '{ "devDependencies": { "oxfmt": "^0.36.0" } }');

    const result = await format();

    expect(installOf(result)).toBe("pnpm install --no-frozen-lockfile");
  });

  it("adds the tool when only the peerDependencies list it", async () => {
    write("package.json", '{ "peerDependencies": { "oxlint": "*" } }');

    const result = await lint();

    expect(installOf(result)).toBe('npm install -D "oxlint"');
  });

  it.each([
    { game: "in the workspace", own: false, install: "pnpm install --no-frozen-lockfile" },
    { game: "apart from it", own: true, install: 'pnpm add -D "oxlint"' },
  ])("the root lists the tool, for a game $game", async ({ own, install }) => {
    write("package.json", '{ "devDependencies": { "oxlint": "*" } }');
    write("pnpm-lock.yaml", "");
    write("pnpm-workspace.yaml", "packages: [game]\n");
    fs.mkdirSync("game");
    write("game/package.json", "{}");
    if (own) write("game/pnpm-lock.yaml", "");
    process.chdir("game");

    const result = await lint();

    expect(installOf(result)).toBe(install);
  });
});

describe("a tool that is not there, in an unusual place", () => {
  it("gives the install of the project from one of its folders", async () => {
    write("pnpm-lock.yaml", "");
    write("package.json", '{ "devDependencies": { "oxlint": "*" } }');
    process.chdir("src");

    const result = await lint();

    expect(installOf(result)).toBe(`cd "${dir}"; pnpm install --no-frozen-lockfile`);
  });

  it("does not give --prefix for a game of an npm workspace, which would not see it", async () => {
    write("package.json", '{ "workspaces": ["game"], "devDependencies": { "oxlint": "*" } }');
    write("package-lock.json", "{}");
    fs.mkdirSync("game/src", { recursive: true });
    write("game/package.json", "{}");
    process.chdir("game/src");

    const result = await lint();

    expect(installOf(result)).toBe(`cd "${dir}/game"; npm install --include-workspace-root`);
  });

  it("does not take a folder of the PATH with the name of the tool for the tool", async () => {
    fs.mkdirSync(path.join(bin, "oxlint"));

    expect(installOf(await lint())).toBe('npm install -D "oxlint"');
  });

  it("gives an install where there is no project and no PATH", async () => {
    fs.rmSync("package.json");
    vi.stubEnv("PATH", undefined);

    const result = await lint();

    expect(installOf(result)).toBe('npm install -D "oxlint"');
    expect(result).toMatchObject({ success: false, exitCode: 1, output: "" });
  });
});

describe("a tool that stops before its end", () => {
  it.each(TOOLS)("gives why $tool was stopped, after what it printed", async ({ tool, core }) => {
    script(path.join(bin, tool), "echo one; echo two >&2; kill -9 $$");

    const { error = "", ...result } = await core();

    expect(result).toEqual({ success: false, exitCode: 1, output: "one\ntwo" });
    expect(error).toContain("SIGKILL");
    expect(error).toContain(`${tool} src`);
  });

  it("gives why a file that cannot run did not start", async () => {
    script(path.join(bin, "oxlint"), "echo one");
    fs.chmodSync(path.join(bin, "oxlint"), 0o644);

    const { error = "" } = await lint();

    expect(error).toContain("EACCES");
  });
});

describe("a tool that is there and does not start", () => {
  it.each([
    { what: "a script with no interpreter", file: "oxlint" },
    { what: "a file with an extension of Windows", file: "oxlint.EXE" },
  ])("does not say that $what is not installed", async ({ file }) => {
    vi.stubEnv("PATHEXT", ".COM;.EXE");
    fs.writeFileSync(path.join(bin, file), "#!/nowhere/sh\n", { mode: 0o755 });

    const { error = "" } = await lint();

    expect(error).toContain("ENOENT");
    expect(error).not.toContain("is not installed");
  });
});

describe("a tool that is there", () => {
  it.each(TOOLS)("runs the $tool of the project, not on the PATH", async ({ tool, core }) => {
    installTool(tool);

    const result = await core({ path: "nowhere" });

    expect(result.output).toMatch(/No files found to lint|Expected at least one target file/);
    expect(result.error).toBeUndefined();
  });

  it("runs the one of the project before the one of the PATH", async () => {
    script(path.join(bin, "oxlint"), "echo of the path");
    fs.mkdirSync("node_modules/.bin", { recursive: true });
    script("node_modules/.bin/oxlint", "echo of the project");

    expect(await lint()).toEqual({ success: true, exitCode: 0, output: "of the project" });
  });

  it.each([
    { on: "on the PATH, as pnpm run puts it", isOnPath: true },
    { on: "not on the PATH", isOnPath: false },
  ])("runs the one of the project before the one of a folder above, $on", async ({ isOnPath }) => {
    fs.mkdirSync("node_modules/.bin", { recursive: true });
    script("node_modules/.bin/oxlint", "echo of the folder above");
    fs.mkdirSync("game");
    process.chdir("game");
    expect(await lint()).toMatchObject({ output: "of the folder above" });

    const own = path.join(dir, "game/node_modules/.bin");
    fs.mkdirSync(own, { recursive: true });
    script(path.join(own, "oxlint"), "echo of the project");
    if (isOnPath) vi.stubEnv("PATH", [own, bin].join(path.delimiter));

    expect(await lint()).toMatchObject({ output: "of the project" });
  });

  it("runs the one of the PATH when the project has none", async () => {
    script(path.join(bin, "oxlint"), "echo of the path");
    // Another variable, but on Windows. It comes first in the environment.
    vi.stubEnv("PATH", undefined);
    vi.stubEnv("Path", "/nowhere");
    vi.stubEnv("PATH", bin);

    expect(await lint()).toEqual({ success: true, exitCode: 0, output: "of the path" });
  });

  it.each([
    { command: "lint", tool: "oxlint", args: [], seen: "no-debugger" },
    { command: "format", tool: "oxfmt", args: ["--check"], seen: "Format issues found" },
  ])(
    "gwen $command gives the faults and the exit code of $tool, and nothing else",
    { timeout: 60_000 },
    async ({ command, tool, args, seen }) => {
      write("oxlint.json", '{ "rules": { "no-debugger": "error" } }');
      write(".oxlintrc.json", '{ "rules": { "no-debugger": "error" } }');
      const link = installTool(tool);
      // As `pnpm gwen` does.
      vi.stubEnv("PATH", [path.dirname(link), bin].join(path.delimiter));

      const { code, out, error } = await runGwen(dir, command, ...args);

      expect(out).toContain(seen);
      expect({ out: timeless(out), code, error }).toEqual({
        ...(await runAlone(link, ...args, "src")),
        error: "",
      });
    },
  );
});
