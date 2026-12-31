/** What stops `gwen build` and `gwen dev` is said once. Only `gwen dev --debug` adds the stack. */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linkModules } from "../link-modules.js";
import { runGwen } from "../run-gwen.js";

let game: string;

beforeEach(async () => {
  game = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-once-"));
  await fs.writeFile(path.join(game, "package.json"), '{ "type": "module" }\n');
  await linkModules(game);
  await write("src/scenes/Main.ts", SCENE);
});

afterEach(async () => {
  await fs.rm(game, { recursive: true, force: true });
});

const SCENE = `import { defineScene } from "@gwenjs/core/scene";
export default defineScene("Main", () => {});
`;
const THROW = 'throw new Error("boom of the game");';
const SETUP = `import { defineGwenModule } from "@gwenjs/kit/module";
const kit = defineGwenModule({ meta: { name: "kit" }, setup() { ${THROW} } });
export default { modules: [kit] };
`;

async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(game, file)), { recursive: true });
  await fs.writeFile(path.join(game, file), text);
}

/** Runs the command to its end. `times` is how often it says the error, `said` all that it prints. */
async function run(...args: string[]) {
  const { code, out, error } = await runGwen(game, ...args);
  const said = out + error;
  return { code, said, error, times: said.split("boom of the game").length - 1 };
}

describe.each([
  { command: "build", code: 3 },
  { command: "dev", code: 1 },
])("gwen $command", ({ command, code }) => {
  it.each([
    { what: "the config", text: `${THROW}\nexport default { modules: [] };\n` },
    { what: "the setup of a module", text: SETUP },
    {
      what: "a Vite plugin",
      text: `const plugin = { name: "own", configResolved() { ${THROW} } };
export default { modules: [], vite: { plugins: [plugin] } };
`,
    },
  ])("says once the error of $what", async ({ text }) => {
    await write("gwen.config.ts", text);

    const end = await run(command);

    expect(end.said).toContain("boom of the game");
    expect(end).toMatchObject({ code, times: 1 });
    expect(end.said).not.toMatch(/^\s+at /m);
  });
});

it("gwen dev says why it cannot read the files that it makes", async () => {
  await write("gwen.config.ts", "export default { modules: [] };\n");
  expect((await run("prepare")).code).toBe(0);
  const types = path.join(game, ".gwen/types");
  await fs.chmod(types, 0o300);

  const { code, said } = await run("dev").finally(() => fs.chmod(types, 0o700));

  expect(said.match(/EACCES/g)).toHaveLength(1);
  expect(code).toBe(1);
});

it.each([{ flags: "--debug" }, { flags: "--debug --verbose" }])(
  "gwen dev shows the stack on stderr too, with $flags",
  async ({ flags }) => {
    const plugin = `{ name: "own", configResolved: function inTheGame() { ${THROW} } }`;
    await write(
      "gwen.config.ts",
      `export default { modules: [], vite: { plugins: [${plugin}] } };\n`,
    );

    const { code, error } = await run("dev", ...flags.split(" "));

    expect(error).toMatch(/^\s+at .*inTheGame/m);
    expect(code).toBe(1);
  },
);

it("gwen build says its end once", async () => {
  await write("gwen.config.ts", "export default { modules: [] };\n");

  const { code, said } = await run("build");

  expect(code).toBe(0);
  expect(said.match(/Build complete in/g)).toHaveLength(1);
});
