/** A command that stops before its end: the code of `gwen` is never 0, and it says so. */

import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linkModules } from "../link-modules.js";
import { runGwen } from "../run-gwen.js";

const BIN = fileURLToPath(new URL("../../bin.js", import.meta.url));
const SCAFFOLD = new URL("../../src/commands/scaffold/package/options.ts", import.meta.url);
const OPTIONS = fileURLToPath(SCAFFOLD);
let game: string;

beforeEach(async () => {
  game = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-stopped-"));
  await write("package.json", '{ "type": "module" }\n');
  await linkModules(game);
});

afterEach(() => fs.rm(game, { recursive: true, force: true }));

async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(game, file)), { recursive: true });
  await fs.writeFile(path.join(game, file), text);
}

const config = (code: string) =>
  write("gwen.config.ts", `${code}\nexport default { modules: [] };\n`);
const written = () => fs.readdir(path.join(game, "dist")).catch(() => []);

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

it("gwen build is an error when Vite writes no page, even over a past build", async () => {
  await write("dist/index.html", "<p>the past build</p>\n");
  await write("gwen.config.ts", "export default { vite: { build: { write: false } } };\n");

  const { code, error } = await runGwen(game, "build");

  expect(error).toContain("Vite ended and wrote no page");
  expect(code).toBe(3);
});

it.each([
  { build: '{ outDir: "other" }', page: "other/index.html" },
  { build: '{ rollupOptions: { input: "game.html" } }', page: "dist/game.html" },
])("gwen build keeps the code 0 when the game asks for $page", async ({ build, page }) => {
  await write("game.html", "<!doctype html><title>Mine</title>\n");
  await write("gwen.config.ts", `export default { vite: { build: ${build} } };\n`);

  const { code, error } = await runGwen(game, "build");

  expect({ code, error }).toEqual({ code: 0, error: "" });
  const written = fs.readFile(path.join(game, page), "utf8").catch(() => "no page");
  expect(await written).toContain("<!doctype html>");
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
  const child = spawn(process.execPath, [BIN, command], {
    cwd: game,
    env: { ...process.env, GWEN_CLI_FORCE_JITI: "1", NO_COLOR: "1", BROWSER: "none" },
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
  const code = `import { createJiti } from "jiti";
const { resolveOptions } = await createJiti(${JSON.stringify(BIN)}).import(${JSON.stringify(OPTIONS)});
process.stdin.isTTY = true;
await resolveOptions(${JSON.stringify(args)});`;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", code], {
    cwd: path.dirname(BIN),
    stdio: "ignore",
  });

  expect(await once(child, "close")).toEqual([130, null]);
});

it("a command that ends well keeps the code 0 and adds nothing", async () => {
  await config("");

  const { code, error } = await runGwen(game, "build");

  expect({ code, error }).toEqual({ code: 0, error: "" });
  expect(await written()).toContain("index.html");
});

it.each(["--help", "--version"])("gwen %s keeps the code 0 and adds nothing", async (flag) => {
  const { code, error } = await runGwen(game, flag);

  expect({ code, error }).toEqual({ code: 0, error: "" });
});
