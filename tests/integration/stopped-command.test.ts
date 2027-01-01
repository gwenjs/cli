/** A command that stops before its end: the code of `gwen` is never 0, and it says so. */

import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkModules } from "../link-modules.js";
import { GWEN_BIN, runGwen } from "../run-gwen.js";

const OPTIONS = new URL("dist/commands/scaffold/package/options.js", pathToFileURL(GWEN_BIN)).href;
let game: string;

beforeEach(async () => {
  game = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-stopped-"));
  await write("package.json", '{ "type": "module" }\n');
  await linkModules(game);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(game, { recursive: true, force: true });
});

async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(game, file)), { recursive: true });
  await fs.writeFile(path.join(game, file), text);
}

const config = (code: string) =>
  write("gwen.config.ts", `${code}\nexport default { modules: [] };\n`);

describe.each(["build", "prepare", "doctor"])("gwen %s", (command) => {
  it.each([
    { why: "waits for ever", code: "await new Promise(() => {});" },
    { why: "ends the process", code: "process.exit(0);" },
  ])("is an error when the config $why", async ({ code }) => {
    await config(code);

    const { code: exit, error } = await runGwen(game, command);

    expect(error).toContain(`gwen ${command} stopped before its end`);
    expect(exit).toBe(1);
  });
});

it.each([
  { command: "build", state: "works", signal: "SIGINT", code: 130 },
  { command: "build", state: "works", signal: "SIGTERM", code: 143 },
  { command: "build", state: "watches", signal: "SIGINT", code: 0 },
  { command: "dev", state: "runs", signal: "SIGINT", code: 0 },
  { command: "preview", state: "runs", signal: "SIGINT", code: 0 },
] as const)("gwen $command that $state ends with $code on $signal", async (row) => {
  const { command, state, signal, code } = row;
  const wait = 'console.log("READY");\nawait new Promise((done) => setTimeout(done, 20_000));';
  await config(state === "works" ? wait : "");
  if (state === "watches") {
    await write("gwen.config.ts", "export default { vite: { build: { watch: {} } } };\n");
  }
  await write("dist/index.html", "<!doctype html>\n");
  const child = spawn(process.execPath, [GWEN_BIN, command], {
    cwd: game,
    env: { ...process.env, NO_COLOR: "1", BROWSER: "none" },
  });
  let said = "";
  child.stderr.on("data", (chunk: Buffer) => (said += chunk.toString()));
  child.stdout.on("data", (chunk: Buffer) => {
    if (/READY|http:|built in/.test(chunk.toString())) child.kill(signal);
  });

  const [exit] = await once(child, "close");

  expect(exit).toBe(code);
  expect(said).not.toContain("stopped before its end");
});

/** The file of this command runs this code as soon as gwen loads it, as a package of it could. */
function loadRuns(command: string, code: string) {
  const hook = `import { registerHooks } from "node:module";
registerHooks({ load: (url, context, next) => url.endsWith("/dist/commands/${command}.js")
  ? { format: "module", source: ${JSON.stringify(`${code}\nexport default {};`)}, shortCircuit: true } : next(url, context) });`;
  vi.stubEnv("NODE_OPTIONS", `--import=data:text/javascript,${encodeURIComponent(hook)}`);
}

it.each([
  { why: "ends the process", code: "process.exit(0);" },
  { why: "waits for ever", code: "await new Promise(() => {});" },
])("gwen build is an error when a package that it loads $why", async ({ code }) => {
  loadRuns("build", code);

  const { code: exit, error } = await runGwen(game, "build");

  expect(error).toContain("gwen build stopped before its end");
  expect(exit).toBe(1);
});

it("a refused promise of gwen itself is an error, and names no file of it", async () => {
  await config("");
  loadRuns("build", 'void Promise.reject(new Error("boom"));');

  const { code, error } = await runGwen(game, "build");

  expect(error).toContain("nothing waited for it: boom\n`await` this promise");
  expect(code).toBe(1);
});

it("a command whose packages do not load is an error, and the others run", async () => {
  await config("");
  loadRuns("dev", 'throw new Error("no such package");');

  const [dev, build] = await Promise.all([
    runGwen(game, "dev"),
    runGwen(game, "build", "--dry-run"),
  ]);

  expect(dev.error).toContain("no such package");
  expect(dev.code).toBe(1);
  expect(build.error).not.toContain("no such package");
  expect(build.code).toBe(0);
});

it("the message names the command after a flag", async () => {
  await config("process.exit(0);");

  const { error } = await runGwen(game, "--verbose", "build");

  expect(error).toContain("gwen build stopped before its end");
});

it.each([
  { question: "name", args: {} },
  { question: "CI", args: { name: "a", renderer: false } },
  { question: "docs", args: { name: "a", renderer: false, "with-ci": false } },
  { question: "scope", args: { name: "a", renderer: false, "with-ci": false, "with-docs": false } },
])("a closed $question question of gwen scaffold ends with 130", async ({ args }) => {
  const code = `import { resolveOptions } from ${JSON.stringify(OPTIONS)};
process.stdin.isTTY = true;
await resolveOptions(${JSON.stringify(args)});`;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", code], {
    cwd: game,
    stdio: "ignore",
  });

  expect(await once(child, "close")).toEqual([130, null]);
});

it("a build that ends well keeps the code 0, adds nothing, and leaves the folder to the config", async () => {
  await write("gwen.config.ts", 'export default { vite: { build: { outDir: "other" } } };\n');

  const { code, error } = await runGwen(game, "build");

  expect({ code, error }).toEqual({ code: 0, error: "" });
  expect(await fs.readdir(path.join(game, "other"))).toContain("index.html");
});

it.each(["--help", "--version"])("gwen %s keeps the code 0 and adds nothing", async (flag) => {
  const { code, error } = await runGwen(game, flag);

  expect({ code, error }).toEqual({ code: 0, error: "" });
});
