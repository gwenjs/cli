/** `gwen prepare` and a `tsconfig.json` as an author writes it: with comments, in any layout. */
import fs from "node:fs";
import { join } from "pathe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepare } from "../../src";
import { logger } from "../../src/utils/logger.js";
import { diagnose } from "../generated-game.js";
import { linkInstalledPackage, makeTmpDir, writeConfig } from "../utils.js";

const OURS = '"./.gwen/tsconfig.json"';
const TYPES = '".gwen/types/**/*.d.ts"';

let tmpDir: string;

beforeEach(() => {
  tmpDir = makeTmpDir();
  writeConfig(tmpDir, "export default { modules: [] };", "gwen.config.ts");
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const write = (name: string, text: string) => fs.writeFileSync(join(tmpDir, name), text);

/** What `prepare` warns of, and the text of `tsconfig.json` after it. */
async function prepareWith(text: string) {
  write("tsconfig.json", text);
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  expect((await prepare({ projectDir: tmpDir })).success).toBe(true);
  const after = fs.readFileSync(join(tmpDir, "tsconfig.json"), "utf-8");
  return { warnings: warn.mock.calls.flat(), after };
}

/** What `tsc --init` of TypeScript 7 writes, shorter. */
const INIT = `{
  // Visit https://aka.ms/tsconfig to read more about this file
  "compilerOptions": {
    // "rootDir": "./src",

    /* Stricter */
    "strict": true,
    "skipLibCheck": true,
  }
}
`;

describe("prepare: only our settings are added to the text of the author", () => {
  it.each([
    {
      what: "comments and a trailing comma",
      before: INIT,
      after: INIT.replace("{", `{\n  "extends": ${OURS},`),
    },
    {
      what: "a list on several lines, with comments and a comma at its end",
      before: `{\n  "extends": ${OURS},\n  "include": [\n    "src", // mine\n    "test", // two, three\n  ],\n}\n`,
      after: `{\n  "extends": ${OURS},\n  "include": [\n    "src", // mine\n    "test", // two, three\n    ${TYPES},\n  ],\n}\n`,
    },
    {
      what: "a list on several lines, with no comma at its end",
      before: `{\n  "extends": ${OURS},\n  "include": [\n    "src",\n    "test" // two, three\n  ]\n}\n`,
      after: `{\n  "extends": ${OURS},\n  "include": [\n    "src",\n    "test", // two, three\n    ${TYPES}\n  ]\n}\n`,
    },
    {
      what: "a list on one line, and one with a comma at its end",
      before: '{ "extends": ["./a.json",], "include": ["src"] }',
      after: `{ "extends": ["./a.json", ${OURS},], "include": ["src", ${TYPES}] }`,
    },
    {
      what: "an indentation with tabs",
      before: '{\n\t"include": [\n\t\t"src"\n\t]\n}\n',
      after: `{\n\t"extends": ${OURS},\n\t"include": [\n\t\t"src",\n\t\t${TYPES}\n\t]\n}\n`,
    },
    {
      what: "an indentation of four spaces",
      before: '{\n    "include": [\n        "src"\n    ]\n}\n',
      after: `{\n    "extends": ${OURS},\n    "include": [\n        "src",\n        ${TYPES}\n    ]\n}\n`,
    },
    {
      what: "the line ends of Windows",
      before: '{\r\n  // mine\r\n  "include": [\r\n    "src"\r\n  ]\r\n}\r\n',
      after: `{\r\n  "extends": ${OURS},\r\n  // mine\r\n  "include": [\r\n    "src",\r\n    ${TYPES}\r\n  ]\r\n}\r\n`,
    },
    {
      what: "a byte order mark",
      before: '\uFEFF{ "include": ["src"] }',
      after: `\uFEFF{ "extends": ${OURS}, "include": ["src", ${TYPES}] }`,
    },
    {
      what: "a base with a comment",
      before: '{\n  "extends": "./base.json", // shared\n}\n',
      after: `{\n  "extends": ["./base.json", ${OURS}], // shared\n}\n`,
    },
    {
      what: "our path with no dot",
      before: '{ "extends": /* ours */ ".gwen/tsconfig.json" }',
      after: `{ "extends": /* ours */ ${OURS} }`,
    },
    {
      what: "an object with only a comment",
      before: "{\n  // nothing yet\n}\n",
      after: `{\n  "extends": ${OURS}\n  // nothing yet\n}\n`,
    },
    {
      what: "a comment on the line of a brace, and of an empty list",
      before: '{ // the game\n  "include": [ /* all */\n  ]\n}\n',
      after: `{ // the game\n  "extends": ${OURS},\n  "include": [ /* all */\n    ${TYPES}\n  ]\n}\n`,
    },
    {
      what: "more comments after a brace, with the line ends of Windows",
      before: '{ /* a */ /* b\r\n c */ // d\r\n  "files": []\r\n}\r\n',
      after: `{ /* a */ /* b\r\n c */ // d\r\n  "extends": ${OURS},\r\n  "files": []\r\n}\r\n`,
    },
    {
      what: "an empty list on two lines, with tabs",
      before: '/*\n * All\n */\n{\n\t"include": [\n\t]\n}\n',
      after: `/*\n * All\n */\n{\n\t"extends": ${OURS},\n\t"include": [\n\t\t${TYPES}\n\t]\n}\n`,
    },
    {
      what: "an empty list on two lines, with no indentation",
      before: '{\n"include": [\n]\n}\n',
      after: `{\n"extends": ${OURS},\n"include": [\n  ${TYPES}\n]\n}\n`,
    },
    {
      what: "two comments with a setting between them on the line of a brace",
      before: '{ /* a */ "files": [], /* b */\n}\n',
      after: `{\n  "extends": ${OURS}, /* a */ "files": [], /* b */\n}\n`,
    },
    {
      what: "a setting that is there twice: TypeScript reads the last one",
      before:
        '{ "extends": "./x.json", "include": ["x"], "extends": "./a.json", "include": ["src"] }',
      after: `{ "extends": "./x.json", "include": ["x"], "extends": ["./a.json", ${OURS}], "include": ["src", ${TYPES}] }`,
    },
    { what: "an empty object", before: "{}", after: `{ "extends": ${OURS} }` },
    {
      what: "empty lists",
      before: '{ "extends": [], "include": [] }',
      after: `{ "extends": [${OURS}], "include": [${TYPES}] }`,
    },
  ])("$what", async ({ before, after }) => {
    expect(await prepareWith(before)).toEqual({ warnings: [], after });
    // The second time, there is nothing to add.
    expect(await prepareWith(after)).toEqual({ warnings: [], after });
  });

  it("the globals of GWEN have their types in the file of `tsc --init`", async () => {
    for (const name of ["app", "core", "kit", "schema"]) {
      linkInstalledPackage(tmpDir, `@gwenjs/${name}`);
    }
    fs.mkdirSync(join(tmpDir, "src"));
    write("src/walk.ts", "export const Walk = defineSystem(() => onUpdate(() => {}));\n");

    await prepareWith(INIT);

    expect(diagnose(tmpDir)).toEqual([]);
  });

  it.each([
    ["a word", "{ oops"],
    ["no comma between two settings", '{ "include": ["src"] "exclude": [] }'],
    ["single quotes", "{ 'include': ['src'] }"],
    ["an empty file", ""],
  ])("gives the lines to add to a file that cannot be read: %s", async (_name, before) => {
    expect(await prepareWith(before)).toEqual({
      warnings: [
        `tsconfig.json cannot be read: it is not changed. Add "extends": ${OURS}. If it has an "include", add ${TYPES} to it`,
      ],
      after: before,
    });
  });
});

describe("prepare: a module that does not work with .gwen/tsconfig.json", () => {
  const options = (compilerOptions: object, rest: object = {}) =>
    JSON.stringify({ extends: "./.gwen/tsconfig.json", ...rest, compilerOptions });

  it.each([
    ["nodenext", {}],
    ["Node20", {}],
    ["nodenext", { moduleResolution: "bundler" }],
    ["commonjs", {}],
    ["umd", {}],
  ])("warns of %s, with %o, and leaves it", async (module, more) => {
    const before = options({ module, ...more });

    expect(await prepareWith(`// mine\n${before}`)).toEqual({
      warnings: [`tsconfig.json: "module": "${module}" does not work with ${OURS} — take it out`],
      after: `// mine\n${before}`,
    });
  });

  it("warns with no comment in the file, and for the last of two `compilerOptions`", async () => {
    const before = `{ "extends": ${OURS}, "compilerOptions": { "module": "esnext" }, "compilerOptions": { "module": "node16" } }`;

    expect(await prepareWith(before)).toEqual({
      warnings: [`tsconfig.json: "module": "node16" does not work with ${OURS} — take it out`],
      after: before,
    });
  });

  it.each([
    ["ESNext", {}],
    ["es2022", {}],
    ["preserve", {}],
    ["nodenext", { moduleResolution: "nodenext" }],
    ["node20", { moduleResolution: "node16" }],
    ["commonjs", { verbatimModuleSyntax: false }],
    // `null` takes away the option of GWEN.
    ["commonjs", { verbatimModuleSyntax: null }],
    ["nodenext", { moduleResolution: null }],
    [null, {}],
  ])("has nothing to say of %s, with %o", async (module, more) => {
    expect((await prepareWith(options({ module, ...more }))).warnings).toEqual([]);
  });

  describe("in a base", () => {
    const FIRST = ["./.gwen/tsconfig.json", "./base.json"];
    const LAST = ["./base.json", "./.gwen/tsconfig.json"];

    beforeEach(() => {
      // The base of the base has it, with a comment.
      write("base.json", '{ "extends": "./deep.json" }');
      write("paths.json", '{ "compilerOptions": { "paths": {} } }');
      write("no-module.json", '{ "compilerOptions": { "module": null } }');
      write("no-resolution.json", '{ "compilerOptions": { "moduleResolution": null } }');
      write(
        "commonjs.json",
        '{ "compilerOptions": { "module": "commonjs", "verbatimModuleSyntax": null } }',
      );
      write("last.json", '{ "compilerOptions": { "module": "preserve" } }');
      write("deep.json", '{ /* node */ "compilerOptions": { "module": "nodenext" } }');
    });

    it.each([
      ["after ours", FIRST],
      ["before one with no module", [...FIRST, "./paths.json"]],
    ])("warns when the base is %s", async (_name, extended) => {
      const before = options({}, { extends: extended });

      expect(await prepareWith(before)).toEqual({
        warnings: [
          `tsconfig.json: "module": "nodenext" from "./base.json", or from one of its bases, does not work with ${OURS} — take it out, or write ${OURS} last in "extends"`,
        ],
        after: before,
      });
    });

    it("names the line of the project when both have one", async () => {
      const { warnings } = await prepareWith(options({ module: "commonjs" }, { extends: FIRST }));

      expect(warnings).toEqual([
        `tsconfig.json: "module": "commonjs" does not work with ${OURS} — take it out`,
      ]);
    });

    it.each([
      ["ours is after the base", {}, LAST],
      ["a later base has a module that works", {}, [...FIRST, "./last.json"]],
      ["a later base takes the module away", {}, [...FIRST, "./no-module.json"]],
      ["a later base takes the resolution away", {}, [...FIRST, "./no-resolution.json"]],
      ["the base has commonjs, and takes the syntax away", {}, [FIRST[0], "./commonjs.json"]],
      ["the project has its own module", { module: "esnext" }, FIRST],
      ["the project has the resolution that goes with it", { moduleResolution: "nodenext" }, FIRST],
    ])("has nothing to say when %s", async (_name, own, extended) => {
      expect((await prepareWith(options(own, { extends: extended }))).warnings).toEqual([]);
    });
  });
});
