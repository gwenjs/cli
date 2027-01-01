/** A promise of a kit that is refused while nothing waits for it: the cli says it in its own words. */

import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { freePort } from "../gwen-server.js";
import { linkModules } from "../link-modules.js";
import { GWEN_BIN, runGwen } from "../run-gwen.js";

const SAYS = "A promise was refused, and nothing waited for it: ";
const FIX =
  "`await` this promise, or catch its error. In a module, `await` it in `setup`: " +
  "`validate` and `features` wait for no promise.\n";
const HINT = "Add --debug to see the whole trace.\n";
let game: string;
let kitFile: string;
let server: ChildProcess | undefined;

beforeEach(async () => {
  // Node writes the real path in a trace, as an address when the file is a module.
  game = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gwen refused (1) ")));
  kitFile = path.join(game, "kit/module.ts");
  await write("package.json", '{ "type": "module" }\n');
  await write("gwen.config.ts", CONFIG);
  await write(
    "src/scenes/Main.ts",
    'import { defineScene } from "@gwenjs/core/scene";\nexport default defineScene("Main", () => {});\n',
  );
  await linkModules(game);
});

afterEach(async () => {
  server?.kill("SIGKILL");
  server = undefined;
  vi.unstubAllEnvs();
  await fs.rm(game, { recursive: true, force: true });
});

const CONFIG = 'import kit from "./kit/module.ts";\nexport default { modules: [kit] };\n';

async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(game, file)), { recursive: true });
  await fs.writeFile(path.join(game, file), text);
}

/** A kit that runs `code` on its line 4, in this function of the module. */
const writeKit = (code: string, where = "validate") =>
  write(
    "kit/module.ts",
    `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({ meta: { name: "kit" },${where === "setup" ? "" : " setup() {},"}
  ${where}() {
    ${code}
    return [];
  },
});
`,
  );

/** Runs the command to its end. `times` is how often it says "boom". */
async function run(...args: string[]) {
  const { code, out, error } = await runGwen(game, ...args);
  return { code, error, times: (out + error).split("boom").length - 1 };
}

const REFUSED = 'void Promise.reject(new Error("boom"));';

it.each([
  { command: "build", where: "validate" },
  { command: "build", where: "features" },
  { command: "dev", where: "validate" },
  { command: "dev", where: "features" },
  { command: "prepare", where: "validate" },
  { command: "info", where: "validate" },
  { command: "doctor", where: "validate" },
])("gwen $command says it, its place and its fix, for $where", async ({ command, where }) => {
  await writeKit(REFUSED, where);

  const { code, error, times } = await run(command);

  expect(error).toContain(`${SAYS}boom\nIn ${kitFile}:4\n${FIX}${HINT}`);
  expect(error).not.toMatch(/^\s+at /m);
  expect({ code, times }).toEqual({ code: 1, times: 1 });
});

it("names the place in a CommonJS file, that Node writes as a path", async () => {
  const late = path.join(game, "kit/late.cjs");
  await write("kit/late.cjs", `module.exports = () => {\n  ${REFUSED}\n};\n`);
  await writeKit('void import("./late.cjs").then((late) => late.default());');

  const { code, error } = await run("build");

  expect(error).toContain(`${SAYS}boom\nIn ${late}:2\n`);
  expect(code).toBe(1);
});

it("names the place in a kit that Node does not read alone", async () => {
  // Node stops at an enum: gwen turns the file into code that it reads.
  await writeKit(`enum Kind { One } ${REFUSED} void Kind.One;`);

  const { code, error } = await run("build");

  expect(error).toContain(`${SAYS}boom\nIn ${kitFile}:4\n`);
  expect(code).toBe(1);
});

it.each([
  ["build", "--debug"],
  ["dev", "--debug"],
  ["doctor", "--debug"],
  ["build", "--debug=true"],
])("gwen %s %s adds the whole trace", async (...args) => {
  await writeKit(REFUSED);

  const { code, error } = await run(...args);

  expect(error).toContain(`${SAYS}boom\nIn ${kitFile}:4\n${FIX}`);
  expect(error).not.toContain(HINT);
  expect(error).toMatch(/^Error: boom\n\s+at .*validate.*module\.ts:4:\d+\)\n\s+at .*@gwenjs/m);
  expect(code).toBe(1);
});

it("reads no --debug after --", async () => {
  await writeKit(REFUSED);

  expect((await run("build", "--", "--debug")).error).toContain(HINT);
});

it("gwen dev that runs says it, and stops its server", async () => {
  await writeKit(`process.once("SIGUSR2", () => { ${REFUSED} });`);
  const port = await freePort();
  const child = spawn(process.execPath, [GWEN_BIN, "dev", "--port", String(port)], {
    cwd: game,
    env: { ...process.env, NO_COLOR: "1", BROWSER: "none" },
  });
  server = child;
  const page = () => fetch(`http://localhost:${port}/`).then((answer) => answer.status);
  let first: number | undefined;
  child.stdout.on("data", async (chunk: Buffer) => {
    if (!chunk.toString().includes("http:")) return;
    first = await page();
    child.kill("SIGUSR2");
  });

  const [error, [code]] = await Promise.all([text(child.stderr), once(child, "close")]);

  expect(error).toContain(`${SAYS}boom\nIn ${kitFile}:4\n`);
  expect({ code, first }).toEqual({ code: 1, first: 200 });
  await expect(page()).rejects.toThrow("fetch failed");
});

it("says once an error that has a message of gwen", async () => {
  await writeKit("void Promise.resolve({}).then(defineGwenModule);");

  const { code, error } = await runGwen(game, "build");

  expect(error).toContain(`${SAYS}GwenModuleDefinitionError: [defineGwenModule()] `);
  expect(error.match(/KIT:MODULE_INVALID/g)).toHaveLength(1);
  expect(code).toBe(1);
});

it.each([
  { command: "build", code: 3 },
  { command: "dev", code: 1 },
])("gwen $command says once an error of setup that it already says", async ({ command, code }) => {
  const refused = 'const refused = Promise.reject(new Error("boom"));';
  await writeKit(`${refused} void refused.finally(() => {}); return refused;`, "setup");

  expect(await run(command)).toMatchObject({ code, times: 1 });
});

it.each([
  { listen: 'on("unhandledRejection", ', code: 0 },
  { listen: 'on("uncaughtException", ', code: 0 },
  { listen: 'on("uncaughtExceptionMonitor", ', code: 1 },
  { listen: "setUncaughtExceptionCaptureCallback(", code: 0 },
])("leaves the error to the game, as Node does: process.$listen", async ({ listen, code }) => {
  await writeKit(REFUSED);
  await write(
    "gwen.config.ts",
    `process.${listen}(error) => console.error("heard: " + error.message));\n${CONFIG}`,
  );

  const { code: end, error } = await run("build");

  expect(error).toContain("heard: boom\n");
  expect(error).not.toContain(SAYS);
  expect(end).toBe(code);
});

it("leaves what NODE_OPTIONS chose", async () => {
  await writeKit(REFUSED);
  vi.stubEnv("NODE_OPTIONS", "--unhandled-rejections=warn");

  const { code, error } = await run("build");

  expect(error).toContain("UnhandledPromiseRejectionWarning");
  expect(error).not.toContain(SAYS);
  expect(code).toBe(0);
});

it("leaves an error that is not of a promise to Node", async () => {
  await writeKit('setImmediate(() => { throw new Error("boom"); });');

  const { code, error } = await run("build");

  expect(error).toMatch(/^Error: boom\n\s+at /m);
  expect(error).not.toContain(SAYS);
  expect(code).toBe(1);
});

/** What the cli says of the promise that `code` refuses in the kit, after `SAYS`. */
async function saidOf(code: string) {
  await writeKit(code);
  const { code: end, error } = await run("build");
  expect(end).toBe(1);
  return error.slice(error.indexOf(SAYS) + SAYS.length);
}

it.each([
  {
    what: "a cause",
    code: 'void Promise.reject(new Error("no start", { cause: new TypeError("boom", { cause: "why" }) }));',
    says: "no start\nCause: TypeError: boom\nCause: why\nIn ",
  },
  {
    what: "a cause that its message says",
    code: 'void Promise.reject(new Error("no start: boom", { cause: new Error("boom") }));',
    says: "no start: boom\nIn ",
  },
  {
    what: "the errors of Promise.any",
    code: 'void Promise.any([Promise.reject(new Error("one")), Promise.reject(new Error("two"))]);',
    says: "AggregateError: All promises were rejected\nCause: one\nCause: two\nIn ",
  },
  {
    what: "a cause in the words of the cli, and one that is not an error",
    code: 'void Promise.reject(new Error("no start", { cause: new Error("refused", { cause: { a: 1 } }) }));',
    says: "no start\nCause: refused\nCause: { a: 1 }\nIn ",
  },
  {
    what: "a cause that is a part of a word",
    code: 'void Promise.reject(new Error("bad config", { cause: new Error("fig", { cause: "fi" }) }));',
    says: "bad config\nCause: fig\nCause: fi\nIn ",
  },
  {
    what: "a cause with a key that an error has",
    code: 'void Promise.reject(new Error("no start", { cause: { stack: "prod" } }));',
    says: "no start\nCause: { stack: 'prod' }\nIn ",
  },
  {
    what: "a cause that is an object with a message",
    code: 'void Promise.reject(new Error("no start", { cause: { code: 1, message: "why" } }));',
    says: "no start\nCause: { code: 1, message: 'why' }\nIn ",
  },
  {
    what: "no cause",
    code: 'void Promise.reject(new Error("boom", { cause: null }));',
    says: "boom\nIn ",
  },
  {
    what: "errors that look the same, or like the words of Node",
    code: 'void Promise.any([Promise.reject(new Error("30 ms")), Promise.reject(new Error("30")), Promise.reject(new Error("rejected"))]);',
    says: "AggregateError: All promises were rejected\nCause: 30 ms\nCause: 30\nCause: rejected\nIn ",
  },
  {
    what: "the words of Node in an error",
    code: "void Promise.reject(new Error('The promise rejected with the reason \"x\".'));",
    says: 'The promise rejected with the reason "x".\nIn ',
  },
  {
    what: "a message that is not a text",
    code: 'const error = new Error("boom"); error.message = { a: 1 }; void Promise.reject(error);',
    says: "{ a: 1 }\nIn ",
  },
  {
    what: "an object made by hand with a stack",
    code: 'const { stack } = new Error("boom"); void Promise.reject({ message: "boom", stack });',
    says: "boom\nIn ",
  },
  {
    what: "a cause that turns in a circle",
    code: 'const error = new Error("boom"); error.cause = error; void Promise.reject(error);',
    says: "boom\nIn ",
  },
])("says all that an error holds: $what", async ({ code, says }) => {
  expect(await saidOf(code)).toContain(`${says}${kitFile}:4\n${FIX}`);
});

it.each([
  {
    what: "a trace in the message",
    code: 'void Promise.reject(new Error("child:\\n    at run (/opt/other.js:12:3)"));',
  },
  {
    what: "a message that changed after the stack",
    code: 'const error = new Error("boom"); void error.stack; error.message = "x".repeat(900); void Promise.reject(error);',
  },
  {
    what: "a message that changed for a word of the path",
    code: 'const error = new Error("boom"); void error.stack; error.message = "kit"; void Promise.reject(error);',
  },
  {
    what: "evaluated code",
    code: 'new Function("void Promise.reject(new Error(1))")();',
  },
  {
    what: "an error of another context",
    code: `void import("node:vm").then((vm) => { throw vm.runInNewContext("new Error(1)"); });`,
  },
])("names the line of the kit: $what", async ({ code }) => {
  const said = await saidOf(code);

  expect(said).toContain(`\nIn ${kitFile}:4\n${FIX}`);
  expect(said.match(/^In /gm)).toHaveLength(1);
});

it("names the line of a frame with no function", async () => {
  const late = path.join(game, "kit/late.mjs");
  await write("kit/late.mjs", 'import fs from "node:fs/promises";\nawait fs.readFile("none");\n');

  expect(await saidOf('void import("./late.mjs");')).toContain(`\nIn ${late}:2\n`);
});

it.each([
  {
    what: "a frame with a wrong address",
    code: 'const error = new Error("boom"); error.stack = "Error: boom\\n    at a (file://host/b.js:1:1)";',
  },
  {
    what: "a proxy that throws",
    code: 'const error = new Proxy(new Error("boom"), { has() { throw new Error("no has"); } });',
  },
])("leaves an error that it cannot read to Node: $what", async ({ code }) => {
  await writeKit(`${code} void Promise.reject(error);`);

  const { code: end, error } = await run("build");

  expect(error).toMatch(/^Error: boom\n\s+at /m);
  expect(error).not.toContain(SAYS);
  expect(end).toBe(1);
});

it.each([
  { what: "a text", code: 'void Promise.reject("boom");', says: '"boom"\n`await`' },
  { what: "an empty text", code: 'void Promise.reject("");', says: '""\n`await`' },
  {
    what: "a text of two lines",
    code: 'void Promise.reject("one\\ntwo");',
    says: '"one\ntwo"\n`await`',
  },
  {
    what: "an object",
    code: "void Promise.reject({ a: 1 });",
    says: '"#<Object>" (of an object, Node does not say what it holds)\n`await`',
  },
  {
    what: "a list",
    code: "void Promise.reject([1]);",
    says: '"[object Array]" (of an object, Node does not say what it holds)\n`await`',
  },
  {
    what: "an object with a key that an error has",
    code: 'void Promise.reject({ stack: "prod", region: "eu" });',
    says: "{ stack: 'prod', region: 'eu' }\n`await`",
  },
  { what: "nothing", code: "void Promise.reject();", says: '"undefined"\n`await`' },
  {
    what: "a stack that is not a text",
    code: 'Error.prepareStackTrace = () => []; void Promise.reject(new Error("boom"));',
    says: "boom\n`await`",
  },
  {
    what: "an error that only Node and gwen made",
    code: 'void import("not-there");',
    says: /^Cannot find package 'not-there' imported from .+module\.ts\n`await`/,
  },
])("names no place that it does not know: $what", async ({ code, says }) => {
  expect(await saidOf(code)).toMatch(says);
});

it("says the kind of an error with no message", async () => {
  expect(await saidOf("void Promise.reject(new TypeError());")).toMatch(/^TypeError\nIn /);
});
