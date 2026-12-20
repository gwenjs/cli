/**
 * Integration tests for build operation
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import { join } from "pathe";
import type { LogObject } from "consola";
import { build } from "../../src";
import { logger } from "../../src/utils/logger.js";
import { linkInstalledPackage, makeTmpDir, writeConfig, MINIMAL_CONFIG } from "../utils.js";

describe("build integration", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("should return success with valid config in dry-run mode", async () => {
    writeConfig(tmpDir, MINIMAL_CONFIG, "gwen.config.ts");

    const result = await build({
      projectDir: tmpDir,
      dryRun: true,
    });

    expect(result.success).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("should use release mode by default", async () => {
    writeConfig(tmpDir, MINIMAL_CONFIG, "gwen.config.ts");

    const result = await build({
      projectDir: tmpDir,
      dryRun: true,
    });

    expect(result.success).toBe(true);
  });

  it("should handle debug mode", async () => {
    writeConfig(tmpDir, MINIMAL_CONFIG, "gwen.config.ts");

    const result = await build({
      projectDir: tmpDir,
      mode: "debug",
      dryRun: true,
    });

    expect(result.success).toBe(true);
  });

  it("should use custom output directory", async () => {
    writeConfig(tmpDir, MINIMAL_CONFIG, "gwen.config.ts");

    const result = await build({
      projectDir: tmpDir,
      outDir: join(tmpDir, "custom-dist"),
      dryRun: true,
    });

    expect(result.success).toBe(true);
  });

  it("should return error when config not found", async () => {
    // Don't write config file
    const result = await build({
      projectDir: tmpDir,
      dryRun: true,
    });

    expect(result.success).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toMatch(/Config loading failed/);
  });

  it("should return error on invalid config", async () => {
    writeConfig(tmpDir, "export default { engine: { maxEntities: 0 } };", "gwen.config.ts");

    const result = await build({
      projectDir: tmpDir,
      dryRun: true,
    });

    expect(result.success).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toContain("engine.maxEntities");
  });

  it("should accept a config that lists plugins and no modules", async () => {
    writeConfig(
      tmpDir,
      "export default { plugins: [{ src: 'legacy-plugin', name: 'legacy-plugin' }] };",
      "gwen.config.ts",
    );

    const result = await build({
      projectDir: tmpDir,
      dryRun: true,
    });

    expect(result.errors).toHaveLength(0);
    expect(result.success).toBe(true);
  });

  it("should measure build duration", async () => {
    writeConfig(tmpDir, MINIMAL_CONFIG, "gwen.config.ts");

    const result = await build({
      projectDir: tmpDir,
      dryRun: true,
    });

    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("should include warnings in result", async () => {
    writeConfig(tmpDir, MINIMAL_CONFIG, "gwen.config.ts");

    const result = await build({
      projectDir: tmpDir,
      dryRun: true,
    });

    expect(Array.isArray(result.warnings)).toBe(true);
  });

  it("should not warn about SharedArrayBuffer for a plugin that declares wasm.sharedMemory", async () => {
    writeConfig(
      tmpDir,
      "export default { plugins: [{ src: 'threads-plugin', name: 'Threads', wasm: { sharedMemory: true } }] };",
      "gwen.config.ts",
    );

    // Collect the warn entries of the real logger; its reporters are restored in `finally`.
    const warnings: unknown[][] = [];
    const reporters = logger.options.reporters;
    logger.setReporters([
      {
        log: (entry: LogObject) => {
          if (entry.type === "warn") warnings.push(entry.args);
        },
      },
    ]);
    let result: Awaited<ReturnType<typeof build>>;
    try {
      result = await build({ projectDir: tmpDir, dryRun: true });
    } finally {
      logger.setReporters(reporters);
    }

    expect(warnings).toEqual([]);
    expect(result.success).toBe(true);
  });

  it("resolves a module package from the project directory, not the working directory", async () => {
    const pkgDir = join(tmpDir, "node_modules", "fake-mod");
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(
      join(pkgDir, "package.json"),
      JSON.stringify({
        name: "fake-mod",
        version: "0.0.0",
        type: "module",
        exports: { "./module": "./module.js" },
      }),
    );
    fs.writeFileSync(
      join(pkgDir, "module.js"),
      'import { defineGwenModule } from "@gwenjs/kit/module";\n' +
        'export default defineGwenModule({ meta: { name: "fake-mod" }, setup() {} });\n',
    );
    linkInstalledPackage(tmpDir, "@gwenjs/kit");
    writeConfig(
      tmpDir,
      "import fakeMod from 'fake-mod/module';\nexport default { modules: [fakeMod] };",
      "gwen.config.ts",
    );

    const result = await build({ projectDir: tmpDir, dryRun: true });

    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
  });
});
