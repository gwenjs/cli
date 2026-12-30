/**
 * Unit tests for `appendModuleToConfig` (config-writer utility)
 *
 * Tests the actual file-writing logic — no mocks on config-writer itself.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { appendModuleToConfig, readConfiguredModules } from "../../src/utils/config-writer.js";

/** Creates an isolated temp directory for each test. */
async function makeTempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "gwen-configwriter-test-"));
}

describe("appendModuleToConfig", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await makeTempDir();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("appends a module to an empty modules array", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(
      configPath,
      `import { defineConfig } from '@gwenjs/app'\nexport default defineConfig({ modules: [] })\n`,
      "utf8",
    );

    await appendModuleToConfig("@gwenjs/physics", { configPath });

    const content = await fs.readFile(configPath, "utf8");
    expect(content).toContain("@gwenjs/physics");
    expect(content).toContain("modules:");
  });

  it("does not duplicate a module already registered", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(
      configPath,
      `import { defineConfig } from '@gwenjs/app'\nexport default defineConfig({ modules: ['@gwenjs/physics'] })\n`,
      "utf8",
    );

    await appendModuleToConfig("@gwenjs/physics", { configPath });

    const content = await fs.readFile(configPath, "utf8");
    // Should appear exactly once.
    const occurrences = content.split("@gwenjs/physics").length - 1;
    expect(occurrences).toBe(1);
  });

  it("writes once a module that it gets twice", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(configPath, "export default { modules: [] };\n");

    await appendModuleToConfig(["@me/kit", "@me/kit"], { configPath });

    const content = await fs.readFile(configPath, "utf8");
    expect(content.split("@me/kit/module")).toHaveLength(2);
    expect(content.split("(),")).toHaveLength(2);
  });

  describe("with the options of a module", () => {
    const moduleOptions = { "@me/kit": "{ modules: { camera: false } }", "@me/other": "{ x: 1 }" };
    const write = async (text: string, names = ["@me/kit", "@me/pad"]) => {
      const configPath = path.join(tmpDir, "gwen.config.ts");
      await fs.writeFile(configPath, text);
      const end: unknown = await appendModuleToConfig(names, {
        configPath,
        moduleOptions,
      }).catch((error: unknown) => error);
      return { end, content: await fs.readFile(configPath, "utf8") };
    };

    it("writes them in the call of that module only", async () => {
      const { content } = await write("export default { modules: [] };\n");

      expect(content).toContain("  pad(),\n  kit({ modules: { camera: false } }),");
    });

    it("cannot write: gives them in the lines", async () => {
      const { end } = await write("export default {};\n");

      const lines = expect.stringContaining(
        "modules: [pad(), kit({ modules: { camera: false } }), …]",
      );
      expect(end).toMatchObject({ name: "ConfigWriteError", lines });
    });

    it("the code uses the modules elsewhere: writes nothing, and gives the lines of each", async () => {
      const text =
        'import kit from "@me/kit/module";\nimport other from "@me/other/module";\nexport const later = [kit(), other()];\nexport default { modules: [] };\n';
      const { end, content } = await write(text, ["@me/kit", "@me/other"]);

      const message = expect.stringContaining("already uses @me/kit, @me/other");
      const lines = expect.stringContaining(
        "modules: [other({ x: 1 }), kit({ modules: { camera: false } }), …]",
      );
      expect(end).toMatchObject({ name: "ConfigWriteError", message, lines });
      expect(content).toBe(text);
    });

    it("the config calls the module already: the lines have its call, and no second import", async () => {
      const text = 'import own from "@me/kit/module";\nexport default { modules: [own()] };\n';
      const { end, content } = await write(text, ["@me/kit"]);

      const lines = "\n  modules: [own({ modules: { camera: false } }), …]\n";
      expect(end).toMatchObject({ name: "ConfigWriteError", lines });
      expect(content).toBe(text);
    });
  });

  it("throws when the config file does not exist", async () => {
    const configPath = path.join(tmpDir, "nonexistent.ts");
    await expect(appendModuleToConfig("@gwenjs/audio", { configPath })).rejects.toThrow(
      "[GWEN:ConfigWriter]",
    );
  });

  it("throws when the modules array marker is missing", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(configPath, `export default {}\n`, "utf8");

    await expect(appendModuleToConfig("@gwenjs/audio", { configPath })).rejects.toThrow(
      "[GWEN:ConfigWriter]",
    );
  });

  it("has nothing to add: writes no file", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");

    await appendModuleToConfig([], { configPath });

    await expect(fs.stat(configPath)).rejects.toThrow("ENOENT");
  });

  it.each([
    { how: "puts the old text back", text: "export default { modules: [] };\n", writes: 2 },
    { how: "writes nothing", text: 'export default { modules: ["@me/kit"] };\n', writes: 0 },
  ])("the game is not right after it: $how, and gives the lines", async ({ text, writes }) => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(configPath, text);
    const rename = vi.spyOn(fs, "rename");
    const seen: string[] = [];

    const end = appendModuleToConfig("@me/kit", {
      configPath,
      verify: async () => {
        seen.push(await fs.readFile(configPath, "utf8"));
        throw new Error("no kit");
      },
    });

    const lines = expect.stringContaining("  modules: [kit(), …]");
    await expect(end).rejects.toMatchObject({ name: "ConfigWriteError", message: "no kit", lines });
    expect(rename).toHaveBeenCalledTimes(writes);
    expect(seen).toEqual([expect.stringMatching(/kit\(\),|"@me\/kit"/)]);
    expect(await fs.readFile(configPath, "utf8")).toBe(text);
  });

  it("the old text cannot come back: gives the lines that it wrote, and not those of the author", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(configPath, 'export default { modules: ["@me/kit"] };\n');
    const { rename } = fs;
    const spy = vi.spyOn(fs, "rename").mockImplementationOnce(rename);
    spy.mockRejectedValue(new Error("the disk is full"));

    const verify = () => Promise.reject(new Error("no kit"));
    const end = appendModuleToConfig(["@me/kit", "@me/pad"], { configPath, verify });

    await expect(end).rejects.toMatchObject({
      isLeftChanged: true,
      lines: '  import pad from "@me/pad/module";\n\n  modules: [pad(), …]\n',
    });
  });

  it("appends multiple different modules independently", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(
      configPath,
      `import { defineConfig } from '@gwenjs/app'\nexport default defineConfig({ modules: [] })\n`,
      "utf8",
    );

    await appendModuleToConfig("@gwenjs/physics", { configPath });
    await appendModuleToConfig("@gwenjs/audio", { configPath });

    const content = await fs.readFile(configPath, "utf8");
    expect(content).toContain("@gwenjs/physics");
    expect(content).toContain("@gwenjs/audio");
  });
});

describe("appendModuleToConfig writes the module as an imported value", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await makeTempDir();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function writeAndAppend(config: string, ...names: string[]): Promise<string> {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(configPath, config, "utf8");
    for (const name of names) await appendModuleToConfig(name, { configPath });
    return fs.readFile(configPath, "utf8");
  }

  it("imports the ./module export of the package and calls it in modules", async () => {
    const content = await writeAndAppend(
      `import { defineConfig } from '@gwenjs/app'\n\nexport default defineConfig({\n  modules: [],\n})\n`,
      "@gwenjs/physics2d",
    );
    expect(content).toBe(
      `import { defineConfig } from '@gwenjs/app'\nimport physics2d from '@gwenjs/physics2d/module'\n\nexport default defineConfig({\n  modules: [\n    physics2d(),\n  ],\n})\n`,
    );
  });

  it("keeps the entries and imports already written, the new module first", async () => {
    const content = await writeAndAppend(
      `import { defineConfig } from '@gwenjs/app'\nimport audio from '@gwenjs/audio/module'\n\nexport default defineConfig({\n  modules: [\n    audio({ volume: 0.5, channels: [1, 2] }),\n  ],\n})\n`,
      "@gwenjs/renderer-html",
    );
    expect(content).toBe(
      `import { defineConfig } from '@gwenjs/app'\nimport audio from '@gwenjs/audio/module'\nimport rendererHtml from '@gwenjs/renderer-html/module'\n\nexport default defineConfig({\n  modules: [\n    rendererHtml(),\n    audio({ volume: 0.5, channels: [1, 2] }),\n  ],\n})\n`,
    );
  });

  it("does not add a module whose ./module export is already imported", async () => {
    const config = `import physics2d from '@gwenjs/physics2d/module'\nexport default { modules: [physics2d({ gravity: 0 })] }\n`;
    expect(await writeAndAppend(config, "@gwenjs/physics2d")).toBe(config);
  });

  it.each([
    {
      how: "a comment on the line of the last import",
      text: 'import a from "a"; // of "me"\nexport default { modules: [] };\n',
      start: 'import a from "a"; // of "me"\nimport input from "@gwenjs/input/module"\nexport',
    },
    {
      how: "the config on the line of the last import",
      text: 'import a from "a"; export default { modules: [] };\n',
      start: 'import a from "a";\nimport input from "@gwenjs/input/module"\n export',
    },
    {
      how: "an import after the list",
      text: 'export default { modules: [] };\nimport a from "a";\n',
      start: "import input from '@gwenjs/input/module'\nexport",
    },
    {
      how: "a letter that takes two places",
      text: '// 🎮 é\nimport a from "a";\nexport default { modules: [] };\n',
      start: '// 🎮 é\nimport a from "a";\nimport input from "@gwenjs/input/module"\nexport',
    },
    {
      how: "a type of the module",
      text: 'import type { Options } from "@gwenjs/input/module";\nimport { type Pad } from "@gwenjs/input/module";\nexport const own: Options & Pad = {};\nexport default { modules: [] };\n',
      start:
        'import type { Options } from "@gwenjs/input/module";\nimport { type Pad } from "@gwenjs/input/module";\nimport input from "@gwenjs/input/module"\nexport',
    },
  ])("writes the import and the call beside $how", async ({ text, start }) => {
    const content = await writeAndAppend(text, "@gwenjs/input");

    expect(content.slice(0, start.length)).toBe(start);
    expect(content).toContain("export default { modules: [\n  input(),\n] };\n");
  });

  it.each([
    ["satisfies", "export default { modules: [§] } satisfies Config;"],
    ["as", "export default { modules: [§] as const };"],
    ["a list that is not null", "export default { modules: [§]! };"],
    ["an exported constant", "export const modules = [§];\nexport default { modules };"],
    ["a constant that is spread", "const base = { modules: [§] };\nexport default { ...base };"],
    ["an export by its name", "const own = { modules: [§] };\nexport { own as default };"],
    ["a function", "export default () => ({ modules: [§] });"],
    ["a call in defineConfig", "export default defineConfig(wrap({ modules: [§] }));"],
    ["two methods", "export default { modules: [§].filter(Boolean).flat() };"],
    [
      "a call with modules of its own",
      "export default wrap({ modules: [§a({ modules: { b: false } })] });",
    ],
    ["a quote in an expression", "export const quote = /'/;\nexport default { modules: [§] };"],
    [
      "a list of another object",
      'export const old = { modules: ["a"] };\nexport default { modules: [§].filter(Boolean) };',
    ],
  ])("writes in the list of a config with %s", async (_, code) => {
    const content = await writeAndAppend(code.replace("§", '"@me/a", '), "@gwenjs/input");

    expect(content).toBe(
      `import input from '@gwenjs/input/module'\n${code.replace("§", 'input(), "@me/a", ')}`,
    );
  });

  it.each([
    [
      "two lists, and none is of the config",
      "const a = { modules: [] };\nconst b = { modules: [] };",
    ],
    ["its list in a function", "const old = { modules: [] };\nexport default { modules: make() };"],
    ["the list of a tool alone", 'export default { vite: { resolve: { modules: ["src"] } } };'],
    ["a constant of itself", "const a = a;\nexport default { modules: a };"],
  ])("does not write in a config with %s", async (_, code) => {
    await expect(writeAndAppend(code, "@gwenjs/input")).rejects.toMatchObject({
      message: expect.stringContaining("Could not find the list of modules"),
      lines: expect.stringContaining("  modules: [input(), …]"),
    });
  });

  it("names the import apart from a name that comes after a quote in an expression", async () => {
    const content = await writeAndAppend(
      "export const quote = /'/;\nconst input = 1;\nexport default { modules: [], input };\n",
      "@gwenjs/input",
    );
    expect(content).toContain("inputModule(),");
  });

  it("uses another value of the package: writes the module", async () => {
    const content = await writeAndAppend(
      'import { Keys } from "@gwenjs/input";\nexport default { modules: [], jump: Keys.Space };\n',
      "@gwenjs/input",
    );
    expect(content).toContain("input(),");
  });

  it.each([
    { how: "another name of the module", text: 'import { pad } from "@gwenjs/input/module";\n' },
    { how: "a module with a longer name", text: 'import inputs from "@gwenjs/input2/module";\n' },
  ])("does not call $how", async ({ text }) => {
    const config = `${text}export default { modules: ["@gwenjs/input2"] };\n`;

    expect(await writeAndAppend(config, "@gwenjs/input")).toBe(
      `${text}import input from "@gwenjs/input/module"\nexport default { modules: [input(), "@gwenjs/input2"] };\n`,
    );
  });

  it("names the import apart from a binding the config already has", async () => {
    const content = await writeAndAppend(
      `import input from './input'\nexport default { modules: [] }\n`,
      "@gwenjs/input",
    );
    expect(content).toContain(`import inputModule from '@gwenjs/input/module'`);
    expect(content).toMatch(/modules: \[\n\s+inputModule\(\),/);
  });
});

describe("readConfiguredModules", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await makeTempDir();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("lists nothing of a comment, of another object, or of an entry that is not a module", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(
      configPath,
      'export const old = { modules: ["@me/old"] };\nexport default {\n  // modules: ["@me/soon"],\n  modules: ["@me/kit", 3, ...kits],\n};\n',
    );
    expect(await readConfiguredModules({ configPath })).toEqual(["@me/kit"]);
  });

  it("lists the packages of imported module values and of string entries, in order", async () => {
    const configPath = path.join(tmpDir, "gwen.config.ts");
    await fs.writeFile(
      configPath,
      `import audio from '@gwenjs/audio/module'\nimport rendererHtml from "@gwenjs/renderer-html/module"\nimport unused from '@gwenjs/camera2d/module'\nexport default {\n  modules: [rendererHtml({ layers: [{ order: 0 }] }), '@gwenjs/physics2d', audio],\n}\n`,
      "utf8",
    );
    expect(await readConfiguredModules({ configPath })).toEqual([
      "@gwenjs/renderer-html",
      "@gwenjs/physics2d",
      "@gwenjs/audio",
    ]);
  });
});
