import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import { join } from "pathe";
import { prepare } from "../../src";
import { logger } from "../../src/utils/logger.js";
import { diagnose } from "../generated-game.js";
import { runGwen } from "../run-gwen.js";
import { linkInstalledPackage, makeTmpDir, writeConfig } from "../utils.js";

const MODULES_CONFIG = `
export default {
  engine: { maxEntities: 1000, targetFPS: 60 },
  modules: [],
};
`;

const MODULE_CONFIG = `
import fakeMod from 'fake-mod/module';
export default {
  engine: { maxEntities: 1000, targetFPS: 60 },
  modules: [fakeMod],
};
`;

/**
 * Install a module package under `<dir>/node_modules/<name>`: the root exports no default,
 * `./module` exports the module value of `defineGwenModule` (the shape of the official plugins).
 * `@gwenjs/kit` is linked so that `./module` can import it from the project.
 */
function writeModulePackage(dir: string, name: string, options: { moduleExport?: boolean } = {}) {
  const pkgDir = join(dir, "node_modules", name);
  fs.mkdirSync(pkgDir, { recursive: true });
  const exports: Record<string, string> = { ".": "./index.js" };
  if (options.moduleExport !== false) exports["./module"] = "./module.js";
  fs.writeFileSync(
    join(pkgDir, "package.json"),
    JSON.stringify({ name, version: "0.0.0", type: "module", exports }),
  );
  fs.writeFileSync(join(pkgDir, "index.js"), "export const useFake = () => 1;\n");
  fs.writeFileSync(
    join(pkgDir, "module.js"),
    `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({
  meta: { name: ${JSON.stringify(name)}, configKey: "fakeMod" },
  setup(_options, gwen) {
    gwen.addAutoImports([{ name: "useFake", from: ${JSON.stringify(name)} }]);
  },
});
`,
  );
  linkInstalledPackage(dir, "@gwenjs/kit");
}

describe("prepare integration", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates .gwen/types/ directory", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(true);
    expect(fs.existsSync(join(tmpDir, ".gwen", "types"))).toBe(true);
  });

  it("generates auto-imports.d.ts", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(true);
    expect(fs.existsSync(join(tmpDir, ".gwen", "types", "auto-imports.d.ts"))).toBe(true);
  });

  it("generates env.d.ts", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(true);
    expect(fs.existsSync(join(tmpDir, ".gwen", "types", "env.d.ts"))).toBe(true);
  });

  it("generates .gwen/tsconfig.json with correct shape", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(true);
    const tsconfigPath = join(tmpDir, ".gwen", "tsconfig.json");
    expect(fs.existsSync(tsconfigPath)).toBe(true);
    const content = JSON.parse(fs.readFileSync(tsconfigPath, "utf-8"));
    expect(content).toHaveProperty("compilerOptions");
    expect(content.compilerOptions).toMatchObject({ noEmit: true });
    expect(content.include).toEqual(expect.arrayContaining([expect.stringContaining("types")]));
  });

  it("patches tsconfig.json to extend .gwen/tsconfig.json", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
    await prepare({ projectDir: tmpDir });
    const tsconfig = JSON.parse(fs.readFileSync(join(tmpDir, "tsconfig.json"), "utf-8"));
    expect(tsconfig.extends).toBe("./.gwen/tsconfig.json");
  });

  it("adds .gwen/ to .gitignore", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
    await prepare({ projectDir: tmpDir });
    const content = fs.readFileSync(join(tmpDir, ".gitignore"), "utf-8");
    expect(content).toContain(".gwen/");
  });

  it("fails gracefully when config not found", async () => {
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(false);
    expect(result.errors[0]).toMatch(/Config/i);
  });

  it("generates baseline files even with no modules", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(true);
    expect(result.files.length).toBeGreaterThan(0);
  });

  it("resolves config written with defineConfig wrapper (CJS/ESM interop)", async () => {
    // Simulate the double-wrap that occurs when `defineConfig` is re-exported
    // through the jiti-register ESM hook. We write a config that uses a
    // `defineConfig`-style wrapper function so the loader must handle
    // the extra `.default` layer without crashing or silently returning empty.
    const configWithWrapper = `
const defineConfig = (cfg) => cfg;
export default defineConfig({
  engine: { maxEntities: 1000, targetFPS: 60 },
  modules: [],
});
`;
    writeConfig(tmpDir, configWithWrapper, "gwen.config.ts");
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(true);
    expect(result.files.length).toBeGreaterThan(0);
  });

  it("reports a clear error when a module fails to load", async () => {
    const configWithBadModule = `
export default {
  engine: { maxEntities: 1000, targetFPS: 60 },
  modules: ['@gwenjs/module-that-does-not-exist'],
};
`;
    writeConfig(tmpDir, configWithBadModule, "gwen.config.ts");
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(false);
    expect(result.errors[0]).toMatch(/@gwenjs\/module-that-does-not-exist/);
  });

  it("writes no events.d.ts that augments @gwenjs/core for a defineEvents call", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
    // The project metadata extractor needs a tsconfig.json that includes the sources.
    fs.writeFileSync(
      join(tmpDir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { target: "ESNext", module: "ESNext" },
        include: ["src/**/*.ts"],
      }),
    );
    fs.mkdirSync(join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(
      join(tmpDir, "src", "Events.ts"),
      `
import { defineEvents } from '@gwenjs/core';
export const PlayerEvents = defineEvents({
  onDeath: null,
});
`,
    );

    const result = await prepare({ projectDir: tmpDir });

    expect(result.success).toBe(true);
    const eventsPath = join(tmpDir, ".gwen", "types", "events.d.ts");
    const content = fs.existsSync(eventsPath) ? fs.readFileSync(eventsPath, "utf-8") : "";
    expect(content).not.toContain("declare module '@gwenjs/core'");
  });

  it("loads a module package from its ./module export when the package root has no default export", async () => {
    writeModulePackage(tmpDir, "fake-mod");
    writeConfig(tmpDir, MODULE_CONFIG, "gwen.config.ts");

    const result = await prepare({ projectDir: tmpDir });

    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const autoImports = fs.readFileSync(
      join(tmpDir, ".gwen", "types", "auto-imports.d.ts"),
      "utf-8",
    );
    expect(autoImports).toContain("useFake");
  });

  it("names the package when the config imports a ./module export it does not declare", async () => {
    writeModulePackage(tmpDir, "fake-mod", { moduleExport: false });
    writeConfig(tmpDir, MODULE_CONFIG, "gwen.config.ts");

    const result = await prepare({ projectDir: tmpDir });

    expect(result.success).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/^Config error: .*Failed to load gwen config/);
    expect(result.errors[0]).toContain("fake-mod");
  });

  it("writes .gwen/index.html with the gwen entry script", async () => {
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");

    const result = await prepare({ projectDir: tmpDir });

    expect(result.success).toBe(true);
    const htmlPath = join(tmpDir, ".gwen", "index.html");
    expect(fs.existsSync(htmlPath)).toBe(true);
    const html = fs.readFileSync(htmlPath, "utf-8");
    expect(html).toContain('<script type="module" src="/@gwenjs/gwen-entry"></script>');
    expect(result.files).toContain(htmlPath);
  });
});

describe("prepare: the include of the project tsconfig", () => {
  const TYPES = ".gwen/types/**/*.d.ts";
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const tsconfigPath = () => join(tmpDir, "tsconfig.json");
  const writeTsconfig = (value: object) => fs.writeFileSync(tsconfigPath(), JSON.stringify(value));
  const readTsconfig = () => fs.readFileSync(tsconfigPath(), "utf-8");
  const parsed = (): Record<string, unknown> => JSON.parse(readTsconfig());

  it("appends the .gwen types to the include of an existing project, user entries untouched", async () => {
    writeTsconfig({ include: ["src/**/*", "gwen.config.ts"], exclude: ["dist"] });
    await prepare({ projectDir: tmpDir });
    const tsconfig = parsed();
    expect(tsconfig["include"]).toEqual(["src/**/*", "gwen.config.ts", TYPES]);
    expect(tsconfig["exclude"]).toEqual(["dist"]);
  });

  it("does not add it twice on a second prepare", async () => {
    writeTsconfig({ include: ["src"] });
    await prepare({ projectDir: tmpDir });
    const first = readTsconfig();
    await prepare({ projectDir: tmpDir });
    expect(readTsconfig()).toBe(first);
    expect(parsed()["include"]).toEqual(["src", TYPES]);
  });

  it("keeps an include that already lists it, in its order", async () => {
    writeTsconfig({ include: [TYPES, "src"], extends: "./.gwen/tsconfig.json" });
    await prepare({ projectDir: tmpDir });
    expect(parsed()["include"]).toEqual([TYPES, "src"]);
  });

  it("fills an empty include", async () => {
    writeTsconfig({ include: [] });
    await prepare({ projectDir: tmpDir });
    expect(parsed()["include"]).toEqual([TYPES]);
  });

  it("adds no include to a project that has none: it inherits the one of .gwen/tsconfig.json", async () => {
    writeTsconfig({ compilerOptions: { strict: true } });
    await prepare({ projectDir: tmpDir });
    expect(parsed()).not.toHaveProperty("include");
  });

  it("leaves an include that is not a list alone", async () => {
    writeTsconfig({ include: "src" });
    const result = await prepare({ projectDir: tmpDir });
    expect(result.success).toBe(true);
    expect(parsed()["include"]).toBe("src");
  });

  it("writes it in the tsconfig it creates", async () => {
    await prepare({ projectDir: tmpDir });
    expect(parsed()["include"]).toContain(TYPES);
  });
});

describe("prepare: a tsconfig.json that is not an object", () => {
  const WARNING = "tsconfig.json is not an object — it is not changed";
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** What `prepare` warns of, and the file after it. */
  async function prepareWith(tsconfig: string) {
    const file = join(tmpDir, "tsconfig.json");
    fs.writeFileSync(file, tsconfig);
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const { success } = await prepare({ projectDir: tmpDir });
    return { success, warnings: warn.mock.calls.flat(), after: fs.readFileSync(file, "utf-8") };
  }

  it.each([
    ["null", "null\n"],
    ["a number", "3"],
    ["a text", '"./base.json"\n'],
    ["a yes or no", "true"],
    ["an empty list", "[ ]\n"],
    ["a list of objects", '[{ "include": ["src"] }]'],
  ])("says it in one warning and leaves the file as it is: %s", async (_name, before) => {
    expect(await prepareWith(before)).toEqual({
      success: true,
      warnings: [WARNING],
      after: before,
    });
  });

  it.each([
    ["not JSON", "{ oops"],
    ["an empty file", ""],
  ])("warns of %s, and leaves the file as it is", async (_name, before) => {
    expect(await prepareWith(before)).toEqual({
      success: true,
      warnings: ["tsconfig.json is not valid JSON — skipping patch"],
      after: before,
    });
  });

  it("changes an empty object, with no warning", async () => {
    const { success, warnings, after } = await prepareWith("{}");

    expect({ success, warnings }).toEqual({ success: true, warnings: [] });
    expect(JSON.parse(after)).toEqual({ extends: "./.gwen/tsconfig.json" });
  });

  it("the command prints the warning, and ends with 0", { timeout: 60_000 }, async () => {
    fs.writeFileSync(join(tmpDir, "tsconfig.json"), "[]");

    const { code, out, error } = await runGwen(tmpDir, "prepare");

    const lines = `${out}${error}`.split("\n").filter((line) => line.includes("tsconfig"));
    expect(lines).toEqual([`[warn] ${WARNING}`]);
    expect(code).toBe(0);
  });
});

describe("prepare: the extends of the author", () => {
  const OURS = "./.gwen/tsconfig.json";
  const TYPES = ".gwen/types/**/*.d.ts";
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    writeConfig(tmpDir, MODULES_CONFIG, "gwen.config.ts");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** What `prepare` says of the file at the normal level of the log, and the file after it. */
  async function prepareWith(tsconfig: object) {
    const file = join(tmpDir, "tsconfig.json");
    fs.writeFileSync(file, JSON.stringify(tsconfig));
    const said: unknown[] = [];
    vi.spyOn(logger, "info").mockImplementation((line) => said.push(line));
    vi.spyOn(logger, "warn").mockImplementation((line) => said.push(line));
    await prepare({ projectDir: tmpDir });
    return { said, after: fs.readFileSync(file, "utf-8") };
  }

  it.each([
    ["a text", "./base.json", ["./base.json", OURS], '"./base.json"'],
    ["a package", "@me/tsconfig", ["@me/tsconfig", OURS], '"@me/tsconfig"'],
    ["a list", ["./b.json", "./a.json"], ["./b.json", "./a.json", OURS], '"./b.json", "./a.json"'],
  ])("keeps %s, adds ours after it, and says it", async (_name, before, list, named) => {
    const { said, after } = await prepareWith({ extends: before });

    expect(JSON.parse(after)).toEqual({ extends: list });
    expect(said).toEqual([`tsconfig.json: "extends" has "${OURS}" now, after ${named}`]);
  });

  it.each([
    ["ours alone", OURS],
    ["ours with no extension", "./.gwen/tsconfig"],
    ["ours as on Windows", ".\\.gwen\\tsconfig.json"],
    ["ours last", ["./base.json", OURS]],
    ["ours first", [OURS, "./base.json"]],
    ["ours alone in a list", [OURS]],
  ])("does not change a file that has it: %s", async (_name, extended) => {
    const before = { include: [TYPES], extends: extended };

    expect(await prepareWith(before)).toEqual({ said: [], after: JSON.stringify(before) });
  });

  it("does not change a file that has it, with the whole path", async () => {
    const before = { include: [TYPES], extends: join(tmpDir, ".gwen", "tsconfig.json") };

    expect(await prepareWith(before)).toEqual({ said: [], after: JSON.stringify(before) });
  });

  it.each([
    ["no extends", {}, OURS],
    ["an empty list", { extends: [] }, [OURS]],
    // TypeScript looks for a package with this name.
    ["ours with no dot", { extends: ".gwen/tsconfig.json" }, OURS],
    [
      "ours with no dot, in a list",
      { extends: [".gwen/tsconfig.json", "./a.json"] },
      [OURS, "./a.json"],
    ],
  ])("writes ours with nothing to say: %s", async (_name, before, extended) => {
    const { said, after } = await prepareWith(before);

    expect(JSON.parse(after)).toEqual({ extends: extended });
    expect(said).toEqual([]);
  });

  it.each([
    ["null", null],
    ["a number", 3],
    ["an object", { path: "./base.json" }],
    ["an empty text", ""],
    ["a list with a number", ["./base.json", 3]],
    ["a list with an empty text", ["./base.json", ""]],
  ])("warns of an extends of another form, and changes nothing: %s", async (_name, extended) => {
    const before = { extends: extended, include: ["src"] };

    expect(await prepareWith(before)).toEqual({
      said: ['tsconfig.json: "extends" is not a path or a list of paths — the file is not changed'],
      after: JSON.stringify(before),
    });
  });

  it("gives the same file, byte for byte, the second time", async () => {
    const { after } = await prepareWith({ extends: "./base.json", include: ["src"] });
    await prepare({ projectDir: tmpDir });

    expect(fs.readFileSync(join(tmpDir, "tsconfig.json"), "utf-8")).toBe(after);
    expect(JSON.parse(after)).toEqual({ extends: ["./base.json", OURS], include: ["src", TYPES] });
  });

  it("the globals of GWEN and a path alias of the base have their types", async () => {
    for (const name of ["app", "core", "kit", "schema"]) {
      linkInstalledPackage(tmpDir, `@gwenjs/${name}`);
    }
    fs.mkdirSync(join(tmpDir, "src", "lib"), { recursive: true });
    fs.writeFileSync(join(tmpDir, "src", "lib", "one.ts"), "export const one = 1;\n");
    fs.writeFileSync(
      join(tmpDir, "src", "walk.ts"),
      `import { one } from "@/lib/one";
export const Walk = defineSystem(() => {
  onUpdate(() => void one.toFixed());
});
export const wrong: string = one;
`,
    );
    // Its `include` takes the place of ours when it is the last.
    const base = { compilerOptions: { paths: { "@/*": ["./src/*"] } }, include: ["src"] };
    fs.writeFileSync(join(tmpDir, "base.json"), JSON.stringify(base));

    await prepareWith({ extends: "./base.json" });

    expect(diagnose(tmpDir)).toEqual(["TS2322 src/walk.ts:5"]);
  });
});
