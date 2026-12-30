/**
 * Unit tests for `appendModuleToConfig` (config-writer utility)
 *
 * Tests the actual file-writing logic — no mocks on config-writer itself.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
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

    it("the text names the modules already: writes nothing, and gives the lines of each", async () => {
      const text = '// soon: "@me/kit" "@me/other"\nexport default { modules: [] };\n';
      const { end, content } = await write(text, ["@me/kit", "@me/other"]);

      const message = expect.stringContaining("already names @me/kit, @me/other");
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
