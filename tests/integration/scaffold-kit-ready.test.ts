/**
 * A package made by `gwen scaffold package` can be brought by a kit: it adds no code to a game that
 * does not use it, and a kit names the type of its options from `./module` alone (gwenjs/gwen#2050).
 *
 * The generated sources are compiled to `dist`, then a game is built and a kit is compiled on them.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Project, ts } from "ts-morph";
import { build } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { generateFiles } from "../../src/commands/scaffold/package/index.js";

const installed = fileURLToPath(new URL("../../node_modules/@gwenjs/", import.meta.url));
const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
  types: [],
  strict: true,
  declaration: true,
  skipLibCheck: true,
};

/** A project that installs the generated and compiled package `name`. */
async function projectWith(name: string, type: "standard" | "renderer"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-scaffold-kit-"));
  dirs.push(dir);
  const modules = path.join(dir, "node_modules");
  await fs.mkdir(path.join(modules, "@gwenjs"), { recursive: true });
  for (const dependency of ["core", "kit", "schema"]) {
    await fs.symlink(path.join(installed, dependency), path.join(modules, "@gwenjs", dependency));
  }
  await generateFiles(
    { name, gwenVersion: "^1.0.0-alpha.0", type, withCi: false, withDocs: false },
    dir,
  );
  const pkg = path.join(dir, name);
  await fs.symlink(pkg, path.join(modules, name));
  const project = new Project({ compilerOptions: { ...OPTIONS, outDir: path.join(pkg, "dist") } });
  project.addSourceFilesAtPaths(path.join(pkg, "src/*.ts"));
  await project.emit();
  return dir;
}

/** The code of a game whose entry is `source`. The framework stays outside. */
async function bundleOf(dir: string, source: string): Promise<string> {
  const input = path.join(dir, "game.js");
  await fs.writeFile(input, source);
  const built = await build({
    root: dir,
    configFile: false,
    logLevel: "silent",
    build: { write: false, rollupOptions: { input, external: /^@gwenjs\// } },
  });
  if (!("output" in built)) throw new Error("one build, one output");
  return built.output.map((file) => (file.type === "chunk" ? file.code : "")).join("\n");
}

/** The errors and the declarations of a kit that imports `./module` alone. */
async function kitOf(dir: string, source: string): Promise<{ errors: string[]; text: string }> {
  const file = path.join(dir, "kit.ts");
  await fs.writeFile(file, source);
  const project = new Project({ compilerOptions: OPTIONS });
  project.addSourceFileAtPath(file);
  const emitted = project.emitToMemory({ emitOnlyDtsFiles: true });
  const text = emitted
    .getFiles()
    .map((out) => out.text)
    .join("\n");
  const errors = [...project.getPreEmitDiagnostics(), ...emitted.getDiagnostics()].map(
    (diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.compilerObject.messageText, "\n"),
  );
  return { errors: [...new Set(errors)], text };
}

const EMPTY_GAME = 'console.log("empty game");\n';

describe.each([
  { type: "standard", optionsType: "MyPluginConfig", options: "{}" },
  {
    type: "renderer",
    optionsType: "MyPluginOptions",
    options: "{ layers: { main: { order: 0 } } }",
  },
] as const)("a scaffolded $type package", ({ type, optionsType, options }) => {
  it("adds nothing to a game that imports it and does not use it", async () => {
    const dir = await projectWith("my-plugin", type);
    const empty = await bundleOf(dir, EMPTY_GAME);
    expect(await bundleOf(dir, `import "my-plugin";\n${EMPTY_GAME}`)).toBe(empty);
    expect(await bundleOf(dir, `import "my-plugin/module";\n${EMPTY_GAME}`)).toBe(empty);
    const used = `import { MyPluginPlugin } from "my-plugin";\nconsole.log(MyPluginPlugin);\n`;
    expect(await bundleOf(dir, used)).toContain("my-plugin");
  });

  it("gives a kit the type of its options from ./module, and the kit emits a call of it", async () => {
    const dir = await projectWith("my-plugin", type);
    const { errors, text } = await kitOf(
      dir,
      `import { defineGwenModule } from "@gwenjs/kit/module";
import myPlugin, { type ${optionsType} } from "my-plugin/module";
export const options: ${optionsType} = ${options};
export const make = () => myPlugin(options);
export default defineGwenModule({ meta: { name: "kit" }, setup() {} });
`,
    );
    expect(errors).toEqual([]);
    expect(text).toMatch(new RegExp(`make: \\(\\) => .*${optionsType}`));
  });

  it("lists the type of its options in public-api.snap.json, under ./module", async () => {
    const dir = await projectWith("my-plugin", type);
    const file = path.join(dir, "node_modules/my-plugin/public-api.snap.json");
    expect(JSON.parse(await fs.readFile(file, "utf8"))["./module"]).toEqual({
      values: ["default"],
      types: [optionsType],
    });
  });
});
