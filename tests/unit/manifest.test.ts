/**
 * Unit tests for manifest generation.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { generateManifest } from "../../src/core/builder/manifest.js";
import { createBuildContext } from "../../src/core/builder/context.js";
import type { BuildContext } from "../../src/core/builder/context.js";

const BASE_CONFIG = {
  engine: { maxEntities: 1000, targetFPS: 60 },
  modules: [],
  plugins: [],
  rootDir: "/tmp/fake",
  dev: false,
} as const;

async function makeTempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "gwen-manifest-test-"));
}

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await makeTempDir();
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

function makeCtx(overrides: Partial<BuildContext> = {}): BuildContext {
  return {
    ...createBuildContext(tmpDir, tmpDir, "release", false),
    config: { ...BASE_CONFIG },
    ...overrides,
  };
}

describe("generateManifest", () => {
  it("throws when config is not loaded", async () => {
    const ctx = makeCtx({ config: undefined });
    await expect(generateManifest(ctx)).rejects.toThrow("Config not loaded");
  });

  it("writes gwen-manifest.json to outDir", async () => {
    const ctx = makeCtx();
    await generateManifest(ctx);
    const manifestPath = path.join(tmpDir, "gwen-manifest.json");
    const exists = await fs
      .access(manifestPath)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(true);
  });

  it("manifest contains version, builtAt, engine and gwen_core plugin, with no path to a WASM file", async () => {
    const ctx = makeCtx();
    await generateManifest(ctx);
    const raw = await fs.readFile(path.join(tmpDir, "gwen-manifest.json"), "utf8");
    const manifest = JSON.parse(raw) as Record<string, unknown>;
    expect(manifest.version).toBeTypeOf("string");
    expect(manifest.builtAt).toBeTypeOf("string");
    expect(manifest.engine).toEqual(BASE_CONFIG.engine);
    const plugins = manifest.plugins as Array<Record<string, unknown>>;
    expect(plugins[0]).toEqual({ name: "gwen_core", type: "wasm" });
  });

  it("includes a WASM plugin with its type and no path: the build writes no file there", async () => {
    const ctx = makeCtx({
      config: {
        ...BASE_CONFIG,
        plugins: [{ name: "physics2d", wasm: { id: "@gwenjs/physics2d" } } as never],
      },
    });
    await generateManifest(ctx);
    const raw = await fs.readFile(path.join(tmpDir, "gwen-manifest.json"), "utf8");
    const manifest = JSON.parse(raw) as Record<string, unknown>;
    const plugins = manifest.plugins as Array<Record<string, unknown>>;
    expect(plugins[1]).toEqual({ name: "physics2d", type: "wasm" });
  });

  it("includes a JS plugin with its type and no path", async () => {
    const ctx = makeCtx({
      config: {
        ...BASE_CONFIG,
        plugins: [{ name: "my-js-plugin" } as never],
      },
    });
    await generateManifest(ctx);
    const raw = await fs.readFile(path.join(tmpDir, "gwen-manifest.json"), "utf8");
    const manifest = JSON.parse(raw) as Record<string, unknown>;
    const plugins = manifest.plugins as Array<Record<string, unknown>>;
    expect(plugins[1]).toEqual({ name: "my-js-plugin", type: "js" });
  });

  it("creates outDir if it does not exist", async () => {
    const nestedOut = path.join(tmpDir, "dist", "nested");
    const ctx = makeCtx({ outDir: nestedOut });
    await generateManifest(ctx);
    const exists = await fs
      .access(path.join(nestedOut, "gwen-manifest.json"))
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(true);
  });
});
