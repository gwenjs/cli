/**
 * Tests for `gwen scaffold package` — verifies templates produce correct
 * file content and the full scaffold generates the expected file tree.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import readline from "node:readline";
import { createJiti } from "jiti";
import { FRAMEWORK_RANGES } from "@gwenjs/schema";
import {
  toPascalCase,
  toCamelCase,
  toPackageName,
  packageJsonTemplate,
  tsconfigTestTemplate,
  viteConfigTemplate,
  vitestConfigTemplate,
  testFileTemplate,
  typesTemplate,
  augmentTemplate,
  pluginTemplate,
  composablesTemplate,
  moduleTemplate,
  indexTemplate,
} from "../../src/commands/scaffold/package/templates/base.js";
import {
  rendererTypesTemplate,
  rendererServiceTemplate,
  rendererPluginTemplate,
  rendererComposablesTemplate,
  rendererModuleTemplate,
  rendererAugmentTemplate,
  rendererIndexTemplate,
  conformanceTestTemplate,
} from "../../src/commands/scaffold/package/templates/renderer.js";
import {
  codeTemplate,
  textTemplate,
  finalizeTemplate,
} from "../../src/commands/scaffold/package/templates/render.js";
import { resolveOptions } from "../../src/commands/scaffold/package/options.js";
import { promptSelect, promptString } from "../../src/utils/prompt.js";
import { scaffoldPackageCommand } from "../../src/commands/scaffold/package/index.js";
import { logger } from "../../src/utils/logger.js";
import scaffoldCommand from "../../src/commands/scaffold/index.js";
import { normalizeScope, isValidScope } from "../../src/utils/validation.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function makeTempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "gwen-scaffold-pkg-"));
}

async function fileExists(p: string): Promise<boolean> {
  return fs
    .access(p)
    .then(() => true)
    .catch(() => false);
}

// ─── Name helpers ─────────────────────────────────────────────────────────────

describe("toPascalCase", () => {
  it("converts kebab-case to PascalCase", () => {
    expect(toPascalCase("my-plugin")).toBe("MyPlugin");
  });
  it("converts single word", () => {
    expect(toPascalCase("audio")).toBe("Audio");
  });
  it("converts multi-word with underscores", () => {
    expect(toPascalCase("my_cool_plugin")).toBe("MyCoolPlugin");
  });
});

describe("toCamelCase", () => {
  it("converts kebab-case to camelCase", () => {
    expect(toCamelCase("my-plugin")).toBe("myPlugin");
  });
  it("converts single word", () => {
    expect(toCamelCase("audio")).toBe("audio");
  });
});

describe("toPackageName", () => {
  it("returns scoped name when scope is provided", () => {
    expect(toPackageName("my-plugin", "monorg")).toBe("@monorg/my-plugin");
  });
  it("returns unscoped name when scope is undefined", () => {
    expect(toPackageName("my-plugin")).toBe("my-plugin");
  });
  it("returns unscoped name when scope is empty string", () => {
    expect(toPackageName("audio", "")).toBe("audio");
  });
});

describe("normalizeScope", () => {
  it("returns undefined for empty string", () => {
    expect(normalizeScope("")).toBeUndefined();
  });
  it("returns undefined for whitespace-only string", () => {
    expect(normalizeScope("   ")).toBeUndefined();
  });
  it("strips leading @ and trims", () => {
    expect(normalizeScope("@monorg")).toBe("monorg");
  });
  it("lowercases the scope", () => {
    expect(normalizeScope("MonOrg")).toBe("monorg");
  });
  it("strips @ and lowercases together", () => {
    expect(normalizeScope("  @MonOrg  ")).toBe("monorg");
  });
  it("returns the scope as-is when no @ prefix", () => {
    expect(normalizeScope("monorg")).toBe("monorg");
  });
});

describe("isValidScope", () => {
  it("accepts lowercase letters", () => {
    expect(isValidScope("monorg")).toBe(true);
  });
  it("accepts digits", () => {
    expect(isValidScope("org42")).toBe(true);
  });
  it("accepts hyphens and underscores", () => {
    expect(isValidScope("my-org_1")).toBe(true);
  });
  it("rejects uppercase letters", () => {
    expect(isValidScope("MonOrg")).toBe(false);
  });
  it("rejects spaces", () => {
    expect(isValidScope("my org")).toBe(false);
  });
  it("rejects special characters", () => {
    expect(isValidScope("my@org")).toBe(false);
  });
  it("rejects empty string", () => {
    expect(isValidScope("")).toBe(false);
  });
  it("rejects scopes longer than 214 chars", () => {
    expect(isValidScope("a".repeat(215))).toBe(false);
  });
  it("accepts exactly 214 chars", () => {
    expect(isValidScope("a".repeat(214))).toBe(true);
  });
});

describe("render helpers", () => {
  it("adds a trailing newline to code templates", () => {
    const rendered = finalizeTemplate(codeTemplate("export const value = 1"));
    expect(rendered).toBe("export const value = 1\n");
  });

  it("preserves an existing trailing newline", () => {
    const rendered = finalizeTemplate(textTemplate("line one\n"));
    expect(rendered).toBe("line one\n");
  });
});

describe("packageJsonTemplate", () => {
  it("sets the correct package name without scope", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("my-plugin", "^0.1.0")));
    expect(pkg.name).toBe("my-plugin");
  });

  it("sets scoped package name when scope is provided", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("my-plugin", "^0.1.0", "monorg")));
    expect(pkg.name).toBe("@monorg/my-plugin");
  });

  it("starts at version 0.1.0", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("audio", "^0.1.0")));
    expect(pkg.version).toBe("0.1.0");
  });

  it('exports "." and "./module" entry points', () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("audio", "^0.1.0")));
    expect(pkg.exports["."]).toBeDefined();
    expect(pkg.exports["./module"]).toBeDefined();
  });

  it("declares core, kit and schema as peers on the framework ranges and never as dependencies", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("audio", "^1.2.3")));
    expect(pkg.peerDependencies).toEqual({
      "@gwenjs/core": "^1.2.3",
      "@gwenjs/kit": "^1.2.3",
      "@gwenjs/schema": FRAMEWORK_RANGES["@gwenjs/schema"],
    });
    const frameworkDependencies = Object.keys(pkg.dependencies ?? {}).filter((key) =>
      key.startsWith("@gwenjs/"),
    );
    expect(frameworkDependencies).toEqual([]);
  });

  it("pins the framework packages in devDependencies to exact versions", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("audio", "^1.2.3")));
    const pinned = Object.keys(pkg.devDependencies)
      .filter((key) => key.startsWith("@gwenjs/"))
      .sort();
    expect(pinned).toEqual([
      "@gwenjs/core",
      "@gwenjs/kit",
      "@gwenjs/plugin-conformance",
      "@gwenjs/schema",
    ]);
    expect(pkg.devDependencies).toMatchObject({
      "@gwenjs/core": "1.0.0-alpha.0",
      "@gwenjs/kit": "1.0.0-alpha.0",
      "@gwenjs/plugin-conformance": "1.0.0-alpha.0",
      "@gwenjs/schema": "1.0.0-alpha.0",
    });
  });

  it("declares the gwen manifest with the plugin type and the provided service", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("audio", "^1.2.3")));
    expect(pkg.gwen).toEqual({ type: "plugin", provides: ["audio"] });
  });

  it("puts vite and typescript in devDependencies", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("audio", "^0.1.0")));
    expect(pkg.devDependencies["vite"]).toBeDefined();
    expect(pkg.devDependencies["typescript"]).toBeDefined();
    expect(pkg.devDependencies["vitest"]).toBeDefined();
    expect(pkg.dependencies).toBeUndefined();
  });

  it("has all required scripts", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("audio", "^0.1.0")));
    expect(pkg.scripts.build).toBe("vite build");
    expect(pkg.scripts.test).toBe("vitest run");
    expect(pkg.scripts.typecheck).toBe("tsc --noEmit");
  });

  it("includes vitest in devDependencies", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("my-plugin", "^0.1.0")));
    expect(pkg.devDependencies["vitest"]).toBeDefined();
  });

  it("includes test script", () => {
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("my-plugin", "^0.1.0")));
    expect(pkg.scripts["test"]).toBeDefined();
    expect(pkg.scripts["test"]).toContain("vitest");
  });
});

describe("typesTemplate", () => {
  it("exports <Name>Config and <Name>Service", () => {
    const content = finalizeTemplate(typesTemplate("audio"));
    expect(content).toContain("export interface AudioConfig");
    expect(content).toContain("export interface AudioService");
  });

  it("uses PascalCase from kebab-case name", () => {
    const content = finalizeTemplate(typesTemplate("my-plugin"));
    expect(content).toContain("export interface MyPluginConfig");
    expect(content).toContain("export interface MyPluginService");
  });

  it("renders interface comments inline in a stable readable block", () => {
    const content = finalizeTemplate(typesTemplate("audio"));
    expect(content).toContain(
      [
        "export interface AudioConfig {",
        "  // Add your plugin configuration options here",
        "}",
      ].join("\n"),
    );
  });
});

describe("augmentTemplate", () => {
  it("augments GwenProvides of @gwenjs/schema with the service key and never targets @gwenjs/core", () => {
    const content = finalizeTemplate(augmentTemplate("audio"));
    expect(content).toContain("declare module '@gwenjs/schema'");
    expect(content).toContain("interface GwenProvides");
    expect(content).toContain("'audio': AudioService");
    expect(content).not.toContain("@gwenjs/core");
  });

  it("imports the service type from ./types.js", () => {
    const content = finalizeTemplate(augmentTemplate("audio"));
    expect(content).toContain("from './types.js'");
  });
});

describe("pluginTemplate", () => {
  it("imports from types.js not index.ts", () => {
    const content = finalizeTemplate(pluginTemplate("audio"));
    expect(content).toContain("from './types.js'");
    expect(content).not.toContain("from './index");
  });

  it("exports the plugin as <Name>Plugin", () => {
    const content = finalizeTemplate(pluginTemplate("audio"));
    expect(content).toContain("export const AudioPlugin = definePlugin");
  });

  it("calls engine.provide with the correct key", () => {
    const content = finalizeTemplate(pluginTemplate("audio"));
    expect(content).toContain("engine.provide('audio'");
  });

  it("declares provides and the options defaults in the first argument of definePlugin", () => {
    const content = finalizeTemplate(pluginTemplate("audio"));
    expect(content).toContain("{ provides: ['audio'], options: { defaults: {} } }");
    expect(content).not.toContain("GwenEngine");
  });
});

describe("composablesTemplate", () => {
  it("imports augment.ts as side-effect", () => {
    const content = finalizeTemplate(composablesTemplate("audio"));
    expect(content).toContain("import './augment.js'");
  });

  it("exports use<Name>()", () => {
    const content = finalizeTemplate(composablesTemplate("audio"));
    expect(content).toContain("export function useAudio()");
  });

  it("names the composable in useEngine so the context error carries it", () => {
    const content = finalizeTemplate(composablesTemplate("audio"));
    expect(content).toContain("useEngine('useAudio')");
    expect(content).not.toContain("useEngine()");
  });

  it("throws GwenPluginNotFoundError with helpful hint", () => {
    const content = finalizeTemplate(composablesTemplate("audio"));
    expect(content).toContain("GwenPluginNotFoundError");
    expect(content).toContain("audio");
  });

  it("throws GwenPluginNotFoundError with scoped hint when scope provided", () => {
    const content = finalizeTemplate(composablesTemplate("audio", "monorg"));
    expect(content).toContain("@monorg/audio");
  });
});

describe("moduleTemplate", () => {
  it("never imports from index.ts", () => {
    const content = finalizeTemplate(moduleTemplate("audio"));
    // Only check actual import statements (not comment lines)
    const importLines = content
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("*") && !line.trimStart().startsWith("//"))
      .join("\n");
    expect(importLines).not.toContain("from './index");
    expect(importLines).not.toContain('from "./index');
  });

  it("adds a PluginDeclaration and no definePluginTypes", () => {
    const content = finalizeTemplate(moduleTemplate("audio"));
    expect(content).toContain("kit.addPlugin({");
    expect(content).not.toContain("definePluginTypes");
    expect(content).not.toContain("addTypeTemplate");
  });

  it("records a declaration of the plugin when the generated setup runs", async () => {
    // Real path: the generated module.ts is loaded and its setup is run, not read as text.
    // It lives under node_modules of the cwd so that @gwenjs/kit/module resolves.
    const root = await fs.mkdtemp(path.join(process.cwd(), "node_modules", ".gwen-scaffold-"));
    const recorded: unknown[] = [];
    let outcome: unknown;
    try {
      await generateFiles(
        {
          name: "audio",
          gwenVersion: "^1.0.0-alpha.0",
          type: "standard",
          withCi: false,
          withDocs: false,
        },
        root,
      );
      const jiti = createJiti(import.meta.url, { fsCache: false, moduleCache: false });
      const loaded = (await jiti.import(path.join(root, "audio", "src", "module.ts"))) as {
        default: { setup: (options: object, kit: object) => unknown };
      };
      const kit = {
        addPlugin: (declaration: unknown) => {
          recorded.push(declaration);
        },
        addAutoImports: () => {},
      };
      try {
        await loaded.default.setup({}, kit);
      } catch (error) {
        outcome = error;
      }
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
    expect(outcome).toBeUndefined();
    expect(recorded).toEqual([
      {
        src: "audio",
        export: "AudioPlugin",
        name: "audio",
        provides: ["audio"],
        options: {},
      },
    ]);
  });

  it("registers the composable for auto-import", () => {
    const content = finalizeTemplate(moduleTemplate("audio"));
    expect(content).toContain("name: 'useAudio'");
    expect(content).toContain("from: 'audio'");
  });

  it("registers the composable with scoped name when scope provided", () => {
    const content = finalizeTemplate(moduleTemplate("audio", "monorg"));
    expect(content).toContain("from: '@monorg/audio'");
  });

  it("formats meta with readable indentation", () => {
    const content = finalizeTemplate(moduleTemplate("audio"));
    expect(content).toContain("  meta: { name: 'audio' },");
    expect(content).not.toContain(["  meta: {", "      name: 'audio'"].join("\n"));
  });
});

describe("indexTemplate", () => {
  it("imports augment.ts as side-effect", () => {
    const content = finalizeTemplate(indexTemplate("audio"));
    expect(content).toContain("import './augment.js'");
  });

  it("re-exports plugin, composables and types", () => {
    const content = finalizeTemplate(indexTemplate("audio"));
    expect(content).toContain("from './plugin.js'");
    expect(content).toContain("from './composables.js'");
    expect(content).toContain("from './types.js'");
  });

  it("does NOT re-export module.ts", () => {
    const content = finalizeTemplate(indexTemplate("audio"));
    expect(content).not.toContain("from './module");
  });
});

describe("viteConfigTemplate", () => {
  it("includes the Vite imports and module entrypoints", () => {
    const content = finalizeTemplate(viteConfigTemplate());
    expect(content).toContain("import { defineConfig } from 'vite'");
    expect(content).toContain("module: resolve(__dirname, 'src/module.ts')");
  });
});

describe("vitestConfigTemplate", () => {
  it("generates a vitest config file", () => {
    const content = finalizeTemplate(vitestConfigTemplate());
    expect(content).toContain("defineConfig");
    expect(content).toContain("vitest/config");
  });

  it("references tsconfig.test.json for typecheck", () => {
    const content = finalizeTemplate(vitestConfigTemplate());
    expect(content).toContain("tsconfig.test.json");
    expect(content).toContain("typecheck");
  });

  it("wraps vitest settings inside the test key", () => {
    const content = finalizeTemplate(vitestConfigTemplate());
    expect(content).toContain("test: {");
  });
});

describe("tsconfigTestTemplate", () => {
  it("extends the main tsconfig", () => {
    const content = finalizeTemplate(tsconfigTestTemplate());
    const parsed = JSON.parse(content);
    expect(parsed.extends).toBe("./tsconfig.json");
  });

  it("includes tests directory", () => {
    const content = finalizeTemplate(tsconfigTestTemplate());
    const parsed = JSON.parse(content);
    expect(parsed.include).toContain("tests/**/*");
  });

  it("has noEmit set to true", () => {
    const content = finalizeTemplate(tsconfigTestTemplate());
    const parsed = JSON.parse(content);
    expect(parsed.compilerOptions.noEmit).toBe(true);
  });
});

describe("testFileTemplate", () => {
  it("generates a basic test file", () => {
    const content = finalizeTemplate(testFileTemplate("my-plugin"));
    expect(content).toContain("describe");
    expect(content).toContain("my-plugin");
    expect(content).toContain("vitest");
  });
});

// ─── Integration test ─────────────────────────────────────────────────────────

import { generateFiles, buildPackageJson } from "../../src/commands/scaffold/package/index.js";

describe("buildPackageJson with scope", () => {
  it("passes scope to packageJsonTemplate", () => {
    const result = buildPackageJson("my-plugin", "^0.1.0", false, "standard", "monorg");
    expect(result).toContain("@monorg/my-plugin");
  });

  it("buildPackageJson without scope uses plain name", () => {
    const result = buildPackageJson("my-plugin", "^0.1.0", false, "standard");
    expect(result).toContain('"name": "my-plugin"');
  });
});

describe("generateFiles integration", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await makeTempDir();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("generates base files only when withCi=false and withDocs=false", async () => {
    await generateFiles(
      {
        name: "test-plugin",
        gwenVersion: "^0.1.0",
        type: "standard",
        withCi: false,
        withDocs: false,
      },
      tmpDir,
    );

    const outputDir = path.join(tmpDir, "test-plugin");
    expect(await fileExists(path.join(outputDir, "package.json"))).toBe(true);
    expect(await fileExists(path.join(outputDir, "tsconfig.json"))).toBe(true);
    expect(await fileExists(path.join(outputDir, ".gitignore"))).toBe(true);
    expect(await fileExists(path.join(outputDir, "src/index.ts"))).toBe(true);
    expect(await fileExists(path.join(outputDir, ".github/workflows/ci.yml"))).toBe(false);
    expect(await fileExists(path.join(outputDir, "docs/index.md"))).toBe(false);
  });

  it("generates CI files when withCi=true", async () => {
    await generateFiles(
      {
        name: "test-plugin",
        gwenVersion: "^0.1.0",
        type: "standard",
        withCi: true,
        withDocs: false,
      },
      tmpDir,
    );

    const outputDir = path.join(tmpDir, "test-plugin");
    expect(await fileExists(path.join(outputDir, ".github/workflows/ci.yml"))).toBe(true);
    expect(await fileExists(path.join(outputDir, ".github/workflows/release.yml"))).toBe(true);
    expect(await fileExists(path.join(outputDir, "release-please-config.json"))).toBe(true);
    expect(await fileExists(path.join(outputDir, ".release-please-manifest.json"))).toBe(true);
  });

  it("generates docs files when withDocs=true", async () => {
    await generateFiles(
      {
        name: "test-plugin",
        gwenVersion: "^0.1.0",
        type: "standard",
        withCi: false,
        withDocs: true,
      },
      tmpDir,
    );

    const outputDir = path.join(tmpDir, "test-plugin");
    expect(await fileExists(path.join(outputDir, "docs/index.md"))).toBe(true);
    expect(await fileExists(path.join(outputDir, "docs/guide/getting-started.md"))).toBe(true);
    expect(await fileExists(path.join(outputDir, "docs/api/index.md"))).toBe(true);
    expect(await fileExists(path.join(outputDir, "docs/examples/index.md"))).toBe(true);
    expect(await fileExists(path.join(outputDir, "docs/.vitepress/config.ts"))).toBe(true);
    expect(await fileExists(path.join(outputDir, ".github/workflows/deploy-docs.yml"))).toBe(true);
  });

  it("package.json includes docs scripts when withDocs=true", async () => {
    await generateFiles(
      {
        name: "test-plugin",
        gwenVersion: "^0.1.0",
        type: "standard",
        withCi: false,
        withDocs: true,
      },
      tmpDir,
    );
    const outputDir = path.join(tmpDir, "test-plugin");
    const pkg = JSON.parse(await fs.readFile(path.join(outputDir, "package.json"), "utf8"));
    expect(pkg.scripts["docs:dev"]).toBe("vitepress dev docs");
    expect(pkg.scripts["docs:build"]).toBe("vitepress build docs");
    expect(pkg.scripts["docs:preview"]).toBe("vitepress preview docs");
    expect(pkg.devDependencies["vitepress"]).toBeDefined();
  });

  it("writes JSON artifacts with trailing newlines", async () => {
    await generateFiles(
      {
        name: "test-plugin",
        gwenVersion: "^0.1.0",
        type: "standard",
        withCi: false,
        withDocs: false,
      },
      tmpDir,
    );

    const outputDir = path.join(tmpDir, "test-plugin");
    const packageJson = await fs.readFile(path.join(outputDir, "package.json"), "utf8");
    const tsconfigJson = await fs.readFile(path.join(outputDir, "tsconfig.json"), "utf8");
    const tsconfigTestJson = await fs.readFile(path.join(outputDir, "tsconfig.test.json"), "utf8");

    expect(packageJson.endsWith("\n")).toBe(true);
    expect(tsconfigJson.endsWith("\n")).toBe(true);
    expect(tsconfigTestJson.endsWith("\n")).toBe(true);
  });

  it("writes docs and workflow artifacts with trailing newlines", async () => {
    await generateFiles(
      {
        name: "test-plugin",
        gwenVersion: "^0.1.0",
        type: "standard",
        withCi: true,
        withDocs: true,
      },
      tmpDir,
    );

    const outputDir = path.join(tmpDir, "test-plugin");
    const docsIndex = await fs.readFile(path.join(outputDir, "docs", "index.md"), "utf8");
    const gettingStarted = await fs.readFile(
      path.join(outputDir, "docs", "guide", "getting-started.md"),
      "utf8",
    );
    const ciWorkflow = await fs.readFile(
      path.join(outputDir, ".github", "workflows", "ci.yml"),
      "utf8",
    );
    const deployDocsWorkflow = await fs.readFile(
      path.join(outputDir, ".github", "workflows", "deploy-docs.yml"),
      "utf8",
    );
    const releaseWorkflow = await fs.readFile(
      path.join(outputDir, ".github", "workflows", "release.yml"),
      "utf8",
    );

    expect(docsIndex.endsWith("\n")).toBe(true);
    expect(gettingStarted.endsWith("\n")).toBe(true);
    expect(ciWorkflow.endsWith("\n")).toBe(true);
    expect(releaseWorkflow.endsWith("\n")).toBe(true);
    expect(deployDocsWorkflow.endsWith("\n")).toBe(true);
  });
});

describe("resolveOptions", () => {
  it("uses flag values when all flags provided", async () => {
    const opts = await resolveOptions({
      name: "my-plugin",
      "gwen-version": "^0.2.0",
      renderer: false,
      "with-ci": true,
      "with-docs": true,
    });
    expect(opts.name).toBe("my-plugin");
    expect(opts.gwenVersion).toBe("^0.2.0");
    expect(opts.withCi).toBe(true);
    expect(opts.withDocs).toBe(true);
    expect(opts.type).toBe("standard");
  });

  it("defaults gwenVersion to the framework range when not provided", async () => {
    const opts = await resolveOptions({
      name: "audio",
      renderer: false,
      "with-ci": false,
      "with-docs": false,
    });
    expect(opts.gwenVersion).toBe("^1.0.0-alpha.0");
  });

  it("defaults withCi and withDocs to false when flags are false", async () => {
    const opts = await resolveOptions({
      name: "audio",
      renderer: false,
      "with-ci": false,
      "with-docs": false,
    });
    expect(opts.withCi).toBe(false);
    expect(opts.withDocs).toBe(false);
  });

  it("sets type to 'renderer' when renderer flag is true", async () => {
    const opts = await resolveOptions({
      name: "my-renderer",
      renderer: true,
      "with-ci": false,
      "with-docs": false,
    });
    expect(opts.type).toBe("renderer");
  });

  it("sets type to 'standard' when renderer flag is false", async () => {
    const opts = await resolveOptions({
      name: "my-plugin",
      renderer: false,
      "with-ci": false,
      "with-docs": false,
    });
    expect(opts.type).toBe("standard");
  });

  describe("scope resolution", () => {
    it("normalizes scope from --scope flag (strips @)", async () => {
      const mockStdout = { isTTY: false, write: vi.fn() };
      vi.spyOn(process, "stdout", "get").mockReturnValue(mockStdout as any);
      const opts = await resolveOptions({
        name: "my-plugin",
        scope: "@monorg",
        renderer: false,
        "with-ci": false,
        "with-docs": false,
      });
      expect(opts.scope).toBe("monorg");
      vi.restoreAllMocks();
    });

    it("normalizes scope from --scope flag (lowercases)", async () => {
      const mockStdout = { isTTY: false, write: vi.fn() };
      vi.spyOn(process, "stdout", "get").mockReturnValue(mockStdout as any);
      const opts = await resolveOptions({
        name: "my-plugin",
        scope: "MYORG",
        renderer: false,
        "with-ci": false,
        "with-docs": false,
      });
      expect(opts.scope).toBe("myorg");
      vi.restoreAllMocks();
    });

    it("returns undefined scope when flag not provided in non-TTY", async () => {
      const mockStdout = { isTTY: false, write: vi.fn() };
      vi.spyOn(process, "stdout", "get").mockReturnValue(mockStdout as any);
      const opts = await resolveOptions({
        name: "my-plugin",
        renderer: false,
        "with-ci": false,
        "with-docs": false,
      });
      expect(opts.scope).toBeUndefined();
      vi.restoreAllMocks();
    });

    it("throws on invalid scope from flag", async () => {
      const mockStdout = { isTTY: false, write: vi.fn() };
      vi.spyOn(process, "stdout", "get").mockReturnValue(mockStdout as any);
      await expect(
        resolveOptions({
          name: "my-plugin",
          scope: "--invalid",
          renderer: false,
          "with-ci": false,
          "with-docs": false,
        }),
      ).rejects.toThrow(/invalid scope/i);
      vi.restoreAllMocks();
    });
  });
});

// ─── CI Workflow templates ────────────────────────────────────────────────────

import {
  ciWorkflowTemplate,
  releaseWorkflowTemplate,
  releasePleaseConfigTemplate,
  releasePleaseManifestTemplate,
} from "../../src/commands/scaffold/package/templates/ci.js";

describe("ciWorkflowTemplate", () => {
  it("triggers on push and pull_request to main", () => {
    const content = ciWorkflowTemplate().content;
    expect(content).toContain("branches: [main]");
    expect(content).toContain("push:");
    expect(content).toContain("pull_request:");
  });

  it("has lint and conformance jobs with a ci-status gate", () => {
    const content = ciWorkflowTemplate().content;
    expect(content).toContain("name: Lint & Format");
    expect(content).toContain("name: conformance");
    expect(content).toContain("name: CI Status");
    expect(content).toContain("needs: [lint, conformance]");
    expect(content).toContain("if: always()");
    expect(content).not.toContain("name: TypeScript");
  });

  it("runs lint and format without installing dependencies", () => {
    const content = ciWorkflowTemplate().content;
    expect(content).not.toContain("--frozen-lockfile");
    expect(content).not.toContain("cache: pnpm");
    expect(content).toContain("npx --yes oxlint@");
    expect(content).toContain("npx --yes oxfmt@");
    expect(content).toContain("permissions:\n  contents: read");
  });

  it("does not make the conformance job wait for lint", () => {
    const content = ciWorkflowTemplate().content;
    const conformance = content.slice(
      content.indexOf("  conformance:"),
      content.indexOf("  ci-status:"),
    );
    expect(conformance).toContain(
      "uses: gwenjs/gwen/.github/workflows/plugin-conformance.yml@v1-alpha",
    );
    expect(conformance).not.toContain("needs:");
  });

  it("calls the gwen plugin conformance workflow", () => {
    const content = ciWorkflowTemplate().content;
    expect(content).toContain(
      "uses: gwenjs/gwen/.github/workflows/plugin-conformance.yml@v1-alpha",
    );
  });
});

describe("releaseWorkflowTemplate", () => {
  it("triggers on workflow_run CI completion", () => {
    const content = releaseWorkflowTemplate().content;
    expect(content).toContain('workflows: ["CI"]');
    expect(content).toContain("workflow_run");
    expect(content).toContain("workflow_run.conclusion == 'success'");
  });

  it("has separate release-please and publish jobs", () => {
    const content = releaseWorkflowTemplate().content;
    expect(content).toContain("name: Release Please");
    expect(content).toContain("name: Publish to npm");
    expect(content).toContain("needs: [release-please]");
    expect(content).toContain("releases_created");
    expect(content).toContain("RELEASE_PLEASE_TOKEN");
  });

  it("publishes to npm with provenance via OIDC", () => {
    const content = releaseWorkflowTemplate().content;
    expect(content).toContain("pnpm publish");
    expect(content).toContain("--provenance");
    expect(content).toContain("id-token: write");
  });

  it("uses the NPM_TOKEN secret when publishing", () => {
    const content = releaseWorkflowTemplate().content;
    expect(content).toContain("name: Publish to npm");
    expect(content).toContain("env:");
    expect(content).toContain("NPM_TOKEN");
    expect(content).toContain("NPM_TOKEN: ${{ secrets.NPM_TOKEN }}");
  });
});

describe("releasePleaseConfigTemplate", () => {
  it("is valid JSON with release-type node", () => {
    const parsed = JSON.parse(releasePleaseConfigTemplate().content);
    expect(parsed["release-type"]).toBe("node");
  });
});

describe("releasePleaseManifestTemplate", () => {
  it("is valid JSON with version 0.1.0", () => {
    const parsed = JSON.parse(releasePleaseManifestTemplate().content);
    expect(parsed["."]).toBe("0.1.0");
  });
});

import {
  vitepressConfigTemplate,
  docsIndexTemplate,
  docsGettingStartedTemplate,
  docsApiTemplate,
  deployDocsWorkflowTemplate,
} from "../../src/commands/scaffold/package/templates/docs.js";

describe("vitepressConfigTemplate", () => {
  it("sets title to the package name", () => {
    const content = finalizeTemplate(vitepressConfigTemplate("my-plugin"));
    expect(content).toContain("my-plugin");
  });

  it("contains a guide and api section in sidebar", () => {
    const content = finalizeTemplate(vitepressConfigTemplate("my-plugin"));
    expect(content).toContain("/guide/");
    expect(content).toContain("/api/");
  });
});

describe("docsIndexTemplate", () => {
  it("references the package name in hero text", () => {
    const content = docsIndexTemplate("my-plugin").content;
    expect(content).toContain("my-plugin");
  });
});

describe("docsGettingStartedTemplate", () => {
  it("includes install command with package name", () => {
    const content = docsGettingStartedTemplate("my-plugin").content;
    expect(content).toContain("my-plugin"); // no scope
  });

  it("imports defineConfig from @gwenjs/app", () => {
    const content = docsGettingStartedTemplate("my-plugin").content;
    expect(content).toContain("import { defineConfig } from '@gwenjs/app'");
  });

  it("includes scoped install command when scope provided", () => {
    const content = docsGettingStartedTemplate("my-plugin", "monorg").content;
    expect(content).toContain("@monorg/my-plugin");
  });
});

describe("docsApiTemplate", () => {
  it("uses PascalCase for service name", () => {
    const content = docsApiTemplate("my-plugin").content;
    expect(content).toContain("MyPluginService");
  });
});

describe("deployDocsWorkflowTemplate", () => {
  it("deploys to GitHub Pages", () => {
    const content = deployDocsWorkflowTemplate().content;
    expect(content).toContain("actions/deploy-pages");
    expect(content).toContain("pnpm docs:build");
  });
});

// ─── resolveOptions interactive branches ─────────────────────────────────────

describe("resolveOptions — interactive prompt branches", () => {
  beforeEach(() => {
    vi.mock("node:readline", () => {
      const mockRl = {
        once: vi.fn((event: string, cb: (line: string) => void) => {
          if (event === "line") cb("y");
        }),
        close: vi.fn(),
      };
      return {
        default: {
          createInterface: vi.fn(() => mockRl),
        },
      };
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(process.stdin, "isTTY");
    Reflect.deleteProperty(process.stdin, "setRawMode");
    vi.restoreAllMocks();
  });

  it("asks for the name, the kind, CI, docs and the scope in a terminal", async () => {
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    Object.defineProperty(process.stdin, "setRawMode", { value: vi.fn(), configurable: true });
    vi.spyOn(process.stdin, "resume").mockReturnValue(process.stdin);
    vi.spyOn(process.stdin, "pause").mockReturnValue(process.stdin);
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
    // vi.mock hoists, so readline mock is active: it answers "y" to each question.
    const answered = resolveOptions({});
    await vi.waitFor(() => expect(process.stdin.listenerCount("data")).toBe(1));
    process.stdin.emit("data", "\u001b[B"); // arrow down: "Renderer package"
    process.stdin.emit("data", "\r");
    expect(await answered).toEqual({
      name: "y",
      gwenVersion: "^1.0.0-alpha.0",
      type: "renderer",
      withCi: true,
      withDocs: true,
      scope: "y",
    });
  });

  it("trims whitespace from gwen-version", async () => {
    const opts = await resolveOptions({
      name: "pkg",
      "gwen-version": "  ^1.0.0  ",
      renderer: false,
      "with-ci": false,
      "with-docs": false,
    });
    expect(opts.gwenVersion).toBe("^1.0.0");
  });
});

describe("scaffold command surface", () => {
  it("does not expose plugin or module subcommands", () => {
    const subs = (scaffoldCommand as any).subCommands ?? {};
    expect(subs.plugin).toBeUndefined();
    expect(subs.module).toBeUndefined();
  });

  it("exposes only the package subcommand", () => {
    const subs = (scaffoldCommand as any).subCommands ?? {};
    expect(subs.package).toBeDefined();
  });
});

// ─── Renderer templates ───────────────────────────────────────────────────────

describe("rendererTypesTemplate", () => {
  it("exports <Name>Options with layers field", () => {
    const src = finalizeTemplate(rendererTypesTemplate("my-renderer"));
    expect(src).toContain("export interface MyRendererOptions");
    expect(src).toContain("layers: Record<string, LayerDef>");
  });

  it("imports LayerDef from @gwenjs/renderer-core", () => {
    const src = finalizeTemplate(rendererTypesTemplate("my-renderer"));
    expect(src).toContain("from '@gwenjs/renderer-core'");
    expect(src).toContain("LayerDef");
  });

  it("exports <Name>Service interface", () => {
    const src = finalizeTemplate(rendererTypesTemplate("my-renderer"));
    expect(src).toContain("export interface MyRendererService");
  });
});

describe("rendererServiceTemplate", () => {
  it("imports defineRendererService from @gwenjs/renderer-core", () => {
    const src = finalizeTemplate(rendererServiceTemplate("my-renderer"));
    expect(src).toContain("defineRendererService");
    expect(src).toContain("from '@gwenjs/renderer-core'");
  });

  it("exports the service as <Name>RendererService", () => {
    const src = finalizeTemplate(rendererServiceTemplate("my-renderer"));
    expect(src).toContain("export const MyRendererRendererService");
  });

  it("includes all required RendererService members", () => {
    const src = finalizeTemplate(rendererServiceTemplate("my-renderer"));
    expect(src).toContain("createElement");
    expect(src).toContain("mount");
    expect(src).toContain("unmount");
    expect(src).toContain("resize");
    expect(src).toContain("flush");
  });

  it("uses renderer:<name> as the service key", () => {
    const src = finalizeTemplate(rendererServiceTemplate("my-renderer"));
    expect(src).toContain("renderer:my-renderer");
  });
});

describe("rendererPluginTemplate", () => {
  it("registers the service with engine.provide", () => {
    const src = finalizeTemplate(rendererPluginTemplate("my-renderer"));
    expect(src).toContain("engine.provide('renderer:my-renderer'");
  });

  it("exports the plugin as <Name>Plugin", () => {
    const src = finalizeTemplate(rendererPluginTemplate("my-renderer"));
    expect(src).toContain("export const MyRendererPlugin");
  });

  it("injects layerManager and registers the service on it", () => {
    const src = finalizeTemplate(rendererPluginTemplate("my-renderer"));
    expect(src).toContain("engine.inject('layerManager')");
    expect(src).toContain(".register(service)");
    expect(src).not.toContain("getOrCreateLayerManager");
  });

  it("flushes the service in the engine:render hook and declares no lifecycle method", () => {
    const src = finalizeTemplate(rendererPluginTemplate("my-renderer"));
    expect(src).toContain("engine.hooks.hook('engine:render'");
    expect(src).toContain("service.flush(");
    expect(src).not.toContain("onRender(");
    expect(src).not.toContain("engine.onStart");
    expect(src).not.toContain("engine.onDestroy");
  });

  it("unregisters the service from the layer manager in teardown and requires layerManager", () => {
    const src = finalizeTemplate(rendererPluginTemplate("my-renderer"));
    expect(src).toMatch(/teardown\(\) \{\s*unregister\?\.\(\)/);
    expect(src).toContain("host.unregister(service.name)");
    expect(src).toContain("requires: { services: ['layerManager'] }");
  });
});

describe("rendererComposablesTemplate", () => {
  it("names the composable in useEngine so the context error carries it", () => {
    const src = finalizeTemplate(rendererComposablesTemplate("my-renderer"));
    expect(src).toContain("useEngine('useMyRenderer').inject('renderer:my-renderer')");
    expect(src).not.toContain("useService");
  });

  it("imports onCleanup from @gwenjs/core", () => {
    const src = finalizeTemplate(rendererComposablesTemplate("my-renderer"));
    expect(src).toContain("onCleanup");
    expect(src).toContain("from '@gwenjs/core'");
    expect(src).not.toContain("from '@gwenjs/core/actor'");
  });

  it("exports useMyRenderer composable", () => {
    const src = finalizeTemplate(rendererComposablesTemplate("my-renderer"));
    expect(src).toContain("export function useMyRenderer");
  });

  it("registers cleanup with onCleanup", () => {
    const src = finalizeTemplate(rendererComposablesTemplate("my-renderer"));
    expect(src).toContain("onCleanup(() => {");
    expect(src).not.toContain("onDestroy(() => {");
  });

  it("imports augment.ts as side-effect", () => {
    const src = finalizeTemplate(rendererComposablesTemplate("my-renderer"));
    expect(src).toContain("import './augment.js'");
  });
});

describe("rendererModuleTemplate", () => {
  it("uses configKey derived from package name", () => {
    const src = finalizeTemplate(rendererModuleTemplate("my-renderer"));
    expect(src).toContain("configKey");
    expect(src).toContain("myRenderer");
  });

  it("sets default layers to { main: { order: 0 } }", () => {
    const src = finalizeTemplate(rendererModuleTemplate("my-renderer"));
    expect(src).toContain("layers");
    expect(src).toContain("order: 0");
  });

  it("adds a PluginDeclaration that requires layerManager and no definePluginTypes", () => {
    const src = finalizeTemplate(rendererModuleTemplate("my-renderer"));
    expect(src).toContain("kit.addPlugin({");
    expect(src).toContain("services: ['layerManager']");
    expect(src).not.toContain("definePluginTypes");
    expect(src).not.toContain("addTypeTemplate");
  });

  it("registers composable for auto-import", () => {
    const src = finalizeTemplate(rendererModuleTemplate("my-renderer"));
    expect(src).toContain("useMyRenderer");
    expect(src).toContain("my-renderer"); // no scope → no @community
  });

  it("registers composable with scoped name when scope provided", () => {
    const src = finalizeTemplate(rendererModuleTemplate("my-renderer", "monorg"));
    expect(src).toContain("@monorg/my-renderer");
  });
});

describe("rendererAugmentTemplate", () => {
  it("augments GwenProvides of @gwenjs/schema with renderer:<name> key", () => {
    const src = finalizeTemplate(rendererAugmentTemplate("my-renderer"));
    expect(src).toContain("declare module '@gwenjs/schema'");
    expect(src).toContain("interface GwenProvides");
    expect(src).toContain("'renderer:my-renderer'");
    expect(src).not.toContain("@gwenjs/core");
  });

  it("does not augment GwenModuleOptions: the options reach the config through the module call", () => {
    const src = finalizeTemplate(rendererAugmentTemplate("my-renderer"));
    expect(src).not.toContain("GwenModuleOptions");
  });
});

describe("rendererIndexTemplate", () => {
  it("re-exports plugin, composables, types", () => {
    const src = finalizeTemplate(rendererIndexTemplate("my-renderer"));
    expect(src).toContain("from './plugin.js'");
    expect(src).toContain("from './composables.js'");
    expect(src).toContain("from './types.js'");
  });

  it("imports augment.ts as side-effect", () => {
    const src = finalizeTemplate(rendererIndexTemplate("my-renderer"));
    expect(src).toContain("import './augment.js'");
  });

  it("does not re-export module.ts", () => {
    const src = finalizeTemplate(rendererIndexTemplate("my-renderer"));
    expect(src).not.toContain("from './module");
  });
});

describe("conformanceTestTemplate", () => {
  it("imports runConformanceTests from @gwenjs/renderer-core/testing", () => {
    const src = finalizeTemplate(conformanceTestTemplate("my-renderer"));
    expect(src).toContain("runConformanceTests");
    expect(src).toContain("from '@gwenjs/renderer-core/testing'");
  });

  it("imports the renderer service from ../src/renderer-service.js", () => {
    const src = finalizeTemplate(conformanceTestTemplate("my-renderer"));
    expect(src).toContain("from '../src/renderer-service.js'");
  });

  it("creates service with layers: { main: { order: 0 } }", () => {
    const src = finalizeTemplate(conformanceTestTemplate("my-renderer"));
    expect(src).toContain("main: { order: 0 }");
  });
});

describe("generateFiles integration — renderer mode", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await makeTempDir();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("generates renderer-specific files when type is renderer", async () => {
    const { generateFiles } = await import("../../src/commands/scaffold/package/index.js");
    await generateFiles(
      {
        name: "my-renderer",
        gwenVersion: "^0.1.0",
        type: "renderer",
        withCi: false,
        withDocs: false,
      },
      tmpDir,
    );
    const out = path.join(tmpDir, "my-renderer");
    expect(await fileExists(path.join(out, "src/renderer-service.ts"))).toBe(true);
    expect(await fileExists(path.join(out, "tests/conformance.test.ts"))).toBe(true);
    expect(await fileExists(path.join(out, "src/plugin.ts"))).toBe(true);
    expect(await fileExists(path.join(out, "src/composables.ts"))).toBe(true);
    expect(await fileExists(path.join(out, "src/module.ts"))).toBe(true);
    expect(await fileExists(path.join(out, "src/augment.ts"))).toBe(true);
    expect(await fileExists(path.join(out, "src/index.ts"))).toBe(true);
    expect(await fileExists(path.join(out, "src/types.ts"))).toBe(true);
  });

  it("the renderer package runs its tests under happy-dom", async () => {
    for (const type of ["renderer", "standard"] as const) {
      await generateFiles(
        { name: `pkg-${type}`, gwenVersion: "^1.2.3", type, withCi: false, withDocs: false },
        tmpDir,
      );
    }
    const read = (name: string, file: string) => fs.readFile(path.join(tmpDir, name, file), "utf8");
    const rendererPkg = JSON.parse(await read("pkg-renderer", "package.json"));
    expect(await read("pkg-renderer", "vitest.config.ts")).toContain('environment: "happy-dom"');
    expect(rendererPkg.devDependencies["happy-dom"]).toBeDefined();
    expect(await read("pkg-standard", "vitest.config.ts")).toContain('environment: "node"');
  });

  it("the renderer template peers on @gwenjs/renderer-core and never lists it under dependencies", async () => {
    await generateFiles(
      {
        name: "my-renderer",
        gwenVersion: "^1.2.3",
        type: "renderer",
        withCi: false,
        withDocs: false,
      },
      tmpDir,
    );
    const out = path.join(tmpDir, "my-renderer");
    const pkg = JSON.parse(await fs.readFile(path.join(out, "package.json"), "utf8"));
    expect(pkg.peerDependencies).toMatchObject({ "@gwenjs/renderer-core": "^1.2.3" });
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain("@gwenjs/renderer-core");
    expect(pkg.devDependencies["@gwenjs/renderer-core"]).toBe("1.0.0-alpha.0");
    expect(pkg.gwen.provides).toEqual(["renderer:my-renderer"]);
    expect(pkg.gwen.requires).toEqual({ services: ["layerManager"] });
  });

  it("the renderer package pins every framework package at one exact version", async () => {
    await generateFiles(
      { name: "r", gwenVersion: "^1.2.3", type: "renderer", withCi: false, withDocs: false },
      tmpDir,
    );
    const pkg = JSON.parse(await fs.readFile(path.join(tmpDir, "r", "package.json"), "utf8"));
    const pins = Object.entries(pkg.devDependencies).filter(([key]) => key.startsWith("@gwenjs/"));
    const packages = ["core", "kit", "plugin-conformance", "schema", "renderer-core", "vite"];
    expect(pins).toEqual(packages.map((name) => [`@gwenjs/${name}`, "1.0.0-alpha.0"]));
  });

  it("asks for the oxfmt of the CLI, which formats the files", async () => {
    const cli = JSON.parse(await fs.readFile("package.json", "utf8"));
    const pkg = JSON.parse(finalizeTemplate(packageJsonTemplate("audio", "^1.2.3")));
    expect(pkg.devDependencies.oxfmt).toBe(cli.dependencies.oxfmt);
  });

  it("writes nothing when the formatter cannot read a file", async () => {
    const options = {
      gwenVersion: "^1.2.3",
      type: "standard",
      withCi: true,
      withDocs: true,
    } as const;
    await expect(generateFiles({ name: "it's", ...options }, tmpDir)).rejects.toThrow(
      /^the code for this name is not valid, in .*\.ts: /,
    );
    expect(await fs.readdir(tmpDir)).toEqual([]);
  });

  it("standard mode does not generate renderer-service.ts or conformance test", async () => {
    const { generateFiles } = await import("../../src/commands/scaffold/package/index.js");
    await generateFiles(
      {
        name: "my-plugin",
        gwenVersion: "^0.1.0",
        type: "standard",
        withCi: false,
        withDocs: false,
      },
      tmpDir,
    );
    const out = path.join(tmpDir, "my-plugin");
    expect(await fileExists(path.join(out, "src/renderer-service.ts"))).toBe(false);
    expect(await fileExists(path.join(out, "tests/conformance.test.ts"))).toBe(false);
  });

  it("standard mode package.json has no @gwenjs/renderer-core peer", async () => {
    await generateFiles(
      {
        name: "my-plugin",
        gwenVersion: "^1.2.3",
        type: "standard",
        withCi: false,
        withDocs: false,
      },
      tmpDir,
    );
    const out = path.join(tmpDir, "my-plugin");
    const pkg = JSON.parse(await fs.readFile(path.join(out, "package.json"), "utf8"));
    expect(Object.keys(pkg.peerDependencies ?? {}).sort()).toEqual([
      "@gwenjs/core",
      "@gwenjs/kit",
      "@gwenjs/schema",
    ]);
  });

  it("every template ships the conformance test and the workflow call", async () => {
    for (const type of ["standard", "renderer"] as const) {
      const name = `${type}-pkg`;
      await generateFiles(
        { name, gwenVersion: "^1.2.3", type, withCi: true, withDocs: false },
        tmpDir,
      );
      const out = path.join(tmpDir, name);
      const testFile = path.join(out, "tests", "plugin.conformance.test.ts");
      expect(await fileExists(testFile)).toBe(true);
      const conformance = await fs.readFile(testFile, "utf8");
      expect(conformance).toContain("describePluginConformance");
      expect(conformance).toContain("@gwenjs/plugin-conformance");
      const ci = await fs.readFile(path.join(out, ".github", "workflows", "ci.yml"), "utf8");
      expect(ci).toContain("plugin-conformance.yml");
    }
  });

  it("the renderer conformance test installs the render host as the framework provider", async () => {
    await generateFiles(
      {
        name: "my-renderer",
        gwenVersion: "^1.2.3",
        type: "renderer",
        withCi: false,
        withDocs: false,
      },
      tmpDir,
    );
    const testFile = path.join(tmpDir, "my-renderer", "tests", "plugin.conformance.test.ts");
    expect(await fileExists(testFile)).toBe(true);
    const src = await fs.readFile(testFile, "utf8");
    expect(src).toContain("RenderHostPlugin");
  });

  it("shows the module as an imported value in README.md and the docs", async () => {
    const read = (name: string, file: string) => fs.readFile(path.join(tmpDir, name, file), "utf8");
    await generateFiles(
      { name: "audio", gwenVersion: "^1.2.3", type: "standard", withCi: false, withDocs: true },
      tmpDir,
    );
    await generateFiles(
      {
        name: "my-renderer",
        gwenVersion: "^1.2.3",
        type: "renderer",
        withCi: false,
        withDocs: true,
      },
      tmpDir,
    );
    expect(await read("audio", "README.md")).toContain(
      "import audio from 'audio/module'\n\nexport default defineConfig({\n  modules: [audio()],\n})",
    );
    expect(await read("my-renderer", "README.md")).toContain(
      "import myRenderer from 'my-renderer/module'\n\nexport default defineConfig({\n  modules: [myRenderer({ layers: { main: { order: 0 } } })],\n})",
    );
    expect(await read("audio", "docs/guide/getting-started.md")).toContain(
      "import audio from 'audio/module'\n\nexport default defineConfig({\n  modules: [audio()],\n})",
    );
    expect(await read("audio", "docs/examples/index.md")).toContain(
      "import audio from 'audio/module'\n\nexport default defineConfig({\n  modules: [\n    audio({\n      // your options\n    }),\n  ],\n})",
    );
    expect(await read("my-renderer", "src/augment.ts")).not.toContain("GwenModuleOptions");
  });

  it("writes README.md, LICENSE and public-api.snap.json that list every exported name", async () => {
    const cases = [
      {
        type: "standard",
        name: "audio",
        exported: ["AudioPlugin", "useAudio", "AudioConfig", "AudioService"],
      },
      {
        type: "renderer",
        name: "my-renderer",
        exported: ["MyRendererPlugin", "useMyRenderer", "MyRendererOptions", "MyRendererService"],
      },
    ] as const;
    for (const { type, name, exported } of cases) {
      await generateFiles(
        { name, gwenVersion: "^1.2.3", type, withCi: false, withDocs: false },
        tmpDir,
      );
      const out = path.join(tmpDir, name);
      for (const file of ["README.md", "LICENSE", "public-api.snap.json"]) {
        expect(await fileExists(path.join(out, file))).toBe(true);
      }
      const readme = await fs.readFile(path.join(out, "README.md"), "utf8");
      const snapshot = await fs.readFile(path.join(out, "public-api.snap.json"), "utf8");
      for (const exportedName of exported) {
        expect(readme).toContain(exportedName);
        expect(snapshot).toContain(exportedName);
      }
      expect(await fs.readFile(path.join(out, "LICENSE"), "utf8")).toContain("MIT License");
      const pkg = JSON.parse(await fs.readFile(path.join(out, "package.json"), "utf8"));
      expect(pkg.license).toBe("MIT");
    }
  });
});

// ─── scaffoldPackageCommand run() handler ─────────────────────────────────────

describe("scaffoldPackageCommand run() handler", () => {
  let tmpDir: string;
  let successSpy: ReturnType<typeof vi.spyOn>;
  let infoSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-run-"));
    vi.spyOn(process, "cwd").mockReturnValue(tmpDir);
    successSpy = vi.spyOn(logger, "success").mockImplementation(() => {});
    infoSpy = vi.spyOn(logger, "info").mockImplementation(() => {});
    errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit");
    }) as never);
  });

  afterEach(async () => {
    Reflect.deleteProperty(process.stdin, "isTTY");
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("logs success message for a standard package", async () => {
    await (scaffoldPackageCommand as any).run({
      args: { name: "my-pkg", renderer: false, "with-ci": false, "with-docs": false },
    });
    expect(successSpy).toHaveBeenCalledWith(
      expect.stringContaining("Package scaffolded at my-pkg/"),
    );
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("pnpm dev"));
  });

  it("logs success message for a renderer package", async () => {
    await (scaffoldPackageCommand as any).run({
      args: { name: "my-renderer", renderer: true, "with-ci": false, "with-docs": false },
    });
    expect(successSpy).toHaveBeenCalledWith(
      expect.stringContaining("Renderer package scaffolded at my-renderer/"),
    );
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("conformance suite"));
  });

  it("exits with validation error when name is invalid", async () => {
    await expect(
      (scaffoldPackageCommand as any).run({
        args: { name: "INVALID NAME", renderer: false, "with-ci": false, "with-docs": false },
      }),
    ).rejects.toThrow("process.exit");
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("Invalid package name"));
  });

  it("shows CI instructions when --with-ci is true", async () => {
    await (scaffoldPackageCommand as any).run({
      args: { name: "my-pkg", renderer: false, "with-ci": true, "with-docs": false },
    });
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("NPM_TOKEN"));
  });

  it("shows docs instructions when --with-docs is true", async () => {
    await (scaffoldPackageCommand as any).run({
      args: { name: "my-pkg", renderer: false, "with-ci": false, "with-docs": true },
    });
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("docs:dev"));
  });

  it("exits with error when name is empty after interactive prompt", async () => {
    // Make readline return empty string so resolveOptions ends up with name=""
    vi.mocked(readline.createInterface).mockImplementationOnce(
      () =>
        ({
          once: vi.fn((event: string, cb: (line: string) => void) => {
            if (event === "line") cb("");
          }),
          close: vi.fn(),
        }) as any,
    );
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    const args = { _: [], renderer: false, "with-ci": false, "with-docs": false, scope: "acme" };
    await expect(
      scaffoldPackageCommand.run?.({
        args: { name: "", "gwen-version": "", ...args },
        cmd: scaffoldPackageCommand,
        rawArgs: [],
      }),
    ).rejects.toThrow("process.exit");
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("Package name cannot be empty"));
  });
});

// ─── promptString readline path ───────────────────────────────────────────────

describe("promptString — readline path", () => {
  it("resolves with trimmed input from readline", async () => {
    let lineCallback: ((line: string) => void) | undefined;
    const mockRl = {
      once: vi.fn((event: string, cb: (line: string) => void) => {
        if (event === "line") lineCallback = cb;
      }),
      close: vi.fn(),
    };
    const createInterfaceSpy = vi.spyOn(readline, "createInterface").mockReturnValue(mockRl as any);
    const writeSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    const promise = promptString("Enter name");
    lineCallback!("  test value  ");
    const result = await promise;

    expect(result).toBe("test value");
    expect(writeSpy).toHaveBeenCalledWith("Enter name: ");

    createInterfaceSpy.mockRestore();
    writeSpy.mockRestore();
  });
});

// ─── promptSelect TTY keyboard navigation ────────────────────────────────────

describe("promptSelect — TTY keyboard navigation", () => {
  const originalIsTTY = process.stdin.isTTY;

  beforeEach(() => {
    (process.stdin as any).isTTY = true;
    (process.stdin as any).setRawMode = vi.fn();
    vi.spyOn(process.stdin, "resume").mockImplementation(() => process.stdin);
    vi.spyOn(process.stdin, "pause").mockImplementation(() => process.stdin);
    vi.spyOn(process.stdin, "setEncoding").mockImplementation(() => process.stdin);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    process.stdin.removeAllListeners("data");
    (process.stdin as any).isTTY = originalIsTTY;
    vi.restoreAllMocks();
  });

  it("selects the first choice when Enter is pressed immediately", async () => {
    const choices = [
      { label: "Option A", value: "a" as const },
      { label: "Option B", value: "b" as const },
    ];
    const resultPromise = promptSelect("Pick", choices);
    process.stdin.emit("data", "\r");
    const result = await resultPromise;
    expect(result).toBe("a");
  });

  it("moves selection down with arrow-down then selects with Enter", async () => {
    const choices = [
      { label: "Option A", value: "a" as const },
      { label: "Option B", value: "b" as const },
    ];
    const resultPromise = promptSelect("Pick", choices);
    process.stdin.emit("data", "\u001b[B"); // arrow down
    process.stdin.emit("data", "\r");
    const result = await resultPromise;
    expect(result).toBe("b");
  });

  it("wraps around to last item when arrow-up is pressed at first item", async () => {
    const choices = [
      { label: "Option A", value: "a" as const },
      { label: "Option B", value: "b" as const },
    ];
    const resultPromise = promptSelect("Pick", choices);
    process.stdin.emit("data", "\u001b[A"); // arrow up (wraps to last)
    process.stdin.emit("data", "\r");
    const result = await resultPromise;
    expect(result).toBe("b");
  });

  it("selects with \\n as well as \\r", async () => {
    const choices = [{ label: "Only", value: "only" as const }];
    const resultPromise = promptSelect("Pick", choices);
    process.stdin.emit("data", "\n");
    const result = await resultPromise;
    expect(result).toBe("only");
  });

  it("ends with 130 when Ctrl+C is pressed", async () => {
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);
    const choices = [
      { label: "Option A", value: "a" as const },
      { label: "Option B", value: "b" as const },
    ];
    promptSelect("Pick", choices);
    process.stdin.emit("data", "\u0003"); // Ctrl+C
    expect(exitSpy).toHaveBeenCalledWith(130);
    exitSpy.mockRestore();
  });

  it("waits when Enter is pressed on an empty list, until Ctrl+C", () => {
    vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
    void promptSelect("Pick", []);
    const press = (key: string) => () => process.stdin.emit("data", key);
    expect(press("\r")).not.toThrow();
    expect(process.stdin.setRawMode).not.toHaveBeenCalledWith(false);
    expect(press("\u0003")).toThrow("exit 130");
  });
});
