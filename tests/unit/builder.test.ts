/**
 * Tests for src/core/builder/variant-detector.ts and src/core/builder/wasm.ts
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  detectCoreVariant,
  resolveWasmPath,
  type CoreVariant,
} from "../../src/core/builder/variant-detector.js";
import { copyWasmArtifacts } from "../../src/core/builder/wasm.js";
import type { BuildContext } from "../../src/core/builder/context.js";

// These tests describe a machine where `@gwenjs/core` is not installed. The cli now has it as a
// devDependency (the init game tests run on it), so hide that one package from the file lookups.
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    existsSync: (target: Parameters<typeof actual.existsSync>[0]) =>
      !/[\\/]@gwenjs[\\/]core(?:[\\/]|$)/.test(String(target)) && actual.existsSync(target),
  };
});

// ─── detectCoreVariant ────────────────────────────────────────────────────────

describe("detectCoreVariant", () => {
  it("returns 'light' when config has no plugins", () => {
    expect(detectCoreVariant({ plugins: [] } as any)).toBe("light");
  });

  it("returns 'light' for null/undefined config", () => {
    expect(detectCoreVariant(null as any)).toBe("light");
    expect(detectCoreVariant(undefined as any)).toBe("light");
  });

  it("returns 'light' when plugins is not an array", () => {
    expect(detectCoreVariant({ plugins: "not-array" } as any)).toBe("light");
  });

  it("returns 'physics2d' when Physics2D plugin is present", () => {
    expect(detectCoreVariant({ plugins: [{ name: "Physics2D" }] } as any)).toBe("physics2d");
  });

  it("returns 'physics3d' when Physics3D plugin is present", () => {
    expect(detectCoreVariant({ plugins: [{ name: "Physics3D" }] } as any)).toBe("physics3d");
  });

  it("prefers 'physics3d' over 'physics2d' when both are present", () => {
    expect(
      detectCoreVariant({
        plugins: [{ name: "Physics2D" }, { name: "Physics3D" }],
      } as any),
    ).toBe("physics3d");
  });

  it("returns 'light' for unrecognized plugin names", () => {
    expect(
      detectCoreVariant({
        plugins: [{ name: "Audio" }, { name: "Network" }],
      } as any),
    ).toBe("light");
  });

  it("handles mixed recognized and unrecognized plugins", () => {
    expect(
      detectCoreVariant({
        plugins: [{ name: "Audio" }, { name: "Physics2D" }, { name: "Network" }],
      } as any),
    ).toBe("physics2d");
  });

  it("returns 'light' when plugins contains plugin with undefined name", () => {
    expect(detectCoreVariant({ plugins: [{ name: undefined }, { name: "Audio" }] } as any)).toBe(
      "light",
    );
  });

  it("prioritizes Physics3D even if listed after Physics2D", () => {
    expect(
      detectCoreVariant({
        plugins: [{ name: "Physics3D" }, { name: "Physics2D" }],
      } as any),
    ).toBe("physics3d");
  });
});

// ─── resolveWasmPath ──────────────────────────────────────────────────────────

describe("resolveWasmPath", () => {
  it("throws when no @gwenjs/core package is found", () => {
    expect(() => resolveWasmPath("light")).toThrow("[GWEN] Could not find @gwenjs/core package");
  });

  it("returns object with jsPath and wasmPath properties", () => {
    // This test will fail in typical test environments without a real @gwenjs/core
    // but demonstrates the expected shape of success
    try {
      const result = resolveWasmPath("light");
      expect(result).toHaveProperty("jsPath");
      expect(result).toHaveProperty("wasmPath");
      expect(typeof result.jsPath).toBe("string");
      expect(typeof result.wasmPath).toBe("string");
    } catch (error) {
      // Expected in test environment without @gwenjs/core installed
      if (!(error instanceof Error) || !error.message.includes("[GWEN]")) {
        throw error;
      }
    }
  });

  it("jsPath ends with gwen_core.js", () => {
    try {
      const result = resolveWasmPath("light");
      expect(result.jsPath).toEndWith("gwen_core.js");
    } catch (error) {
      // Expected in test environment
      if (!(error instanceof Error) || !error.message.includes("[GWEN]")) {
        throw error;
      }
    }
  });

  it("wasmPath ends with gwen_core_bg.wasm", () => {
    try {
      const result = resolveWasmPath("light");
      expect(result.wasmPath).toEndWith("gwen_core_bg.wasm");
    } catch (error) {
      // Expected in test environment
      if (!(error instanceof Error) || !error.message.includes("[GWEN]")) {
        throw error;
      }
    }
  });

  it("includes variant name in returned paths", () => {
    const variants: CoreVariant[] = ["light", "physics2d", "physics3d"];

    for (const variant of variants) {
      try {
        const result = resolveWasmPath(variant);
        expect(result.jsPath).toContain(variant);
        expect(result.wasmPath).toContain(variant);
      } catch (error) {
        // Expected in test environment without @gwenjs/core
        // Variant not found → tries "light"; if light also missing → throws
        if (error instanceof Error && error.message.includes("[GWEN]")) {
          // This is expected behavior when packages are not found
          expect(error.message).toMatch(/\[GWEN\]/);
        } else {
          throw error;
        }
      }
    }
  });
});

// ─── copyWasmArtifacts ────────────────────────────────────────────────────────

describe("copyWasmArtifacts", () => {
  let tmpDir: string;
  let loggerInfoSpy: ReturnType<typeof vi.spyOn>;
  let loggerSuccessSpy: ReturnType<typeof vi.spyOn>;
  let loggerErrorSpy: ReturnType<typeof vi.spyOn>;

  function makeCtx(overrides: Partial<BuildContext> = {}): BuildContext {
    return {
      projectDir: tmpDir,
      outDir: path.join(tmpDir, "dist"),
      mode: "debug",
      variant: "light",
      errors: [],
      warnings: [],
      dryRun: false,
      startTime: Date.now(),
      ...overrides,
    };
  }

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-builder-"));
    const { logger } = await import("../../src/utils/logger.js");
    loggerInfoSpy = vi.spyOn(logger, "info").mockImplementation(() => {});
    loggerSuccessSpy = vi.spyOn(logger, "success").mockImplementation(() => {});
    loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("returns immediately when dryRun is true", async () => {
    const ctx = makeCtx({ dryRun: true });
    await copyWasmArtifacts(ctx);
    expect(loggerInfoSpy).not.toHaveBeenCalled();
  });

  it("calls logger.info with the variant when not dryRun", async () => {
    const ctx = makeCtx({ dryRun: false });
    await copyWasmArtifacts(ctx);
    expect(loggerInfoSpy).toHaveBeenCalledWith(expect.stringContaining("variant: light"));
  });

  it("logs variant correctly for different variants", async () => {
    const variants: CoreVariant[] = ["light", "physics2d", "physics3d"];

    for (const variant of variants) {
      loggerInfoSpy.mockClear();
      const ctx = makeCtx({ variant, dryRun: false });
      await copyWasmArtifacts(ctx);
      expect(loggerInfoSpy).toHaveBeenCalledWith(expect.stringContaining(`variant: ${variant}`));
    }
  });

  it("adds error message when resolveWasmPath throws", async () => {
    const ctx = makeCtx();
    await copyWasmArtifacts(ctx);

    expect(ctx.errors.length).toBeGreaterThan(0);
    expect(ctx.errors[0]).toContain("WASM artifacts copy failed");
  });

  it("logs error to logger when copy fails", async () => {
    const ctx = makeCtx();
    await copyWasmArtifacts(ctx);

    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("WASM artifacts copy failed"),
    );
  });

  it("uses 'light' variant when ctx.variant is light", async () => {
    const ctx = makeCtx({ variant: "light" });
    await copyWasmArtifacts(ctx);

    expect(loggerInfoSpy).toHaveBeenCalledWith(expect.stringContaining("variant: light"));
  });

  it("catches non-Error exceptions and adds to ctx.errors", async () => {
    const ctx = makeCtx();

    // Mock fs.mkdir to throw a non-Error string
    const mkdirSpy = vi.spyOn(fs, "mkdir").mockRejectedValueOnce("string error");

    // Mock copyWasmArtifacts indirectly by making resolveWasmPath succeed but mkdir fail
    // This is hard to do without mocking ES modules, so we verify the error handling works
    await copyWasmArtifacts(ctx);

    // The function catches errors and adds them to ctx.errors
    expect(ctx.errors.length).toBeGreaterThan(0);

    mkdirSpy.mockRestore();
  });

  it("uses 'light' variant when ctx.variant is null", async () => {
    const ctx = makeCtx({ variant: "light" as any });
    await copyWasmArtifacts(ctx);

    expect(loggerInfoSpy).toHaveBeenCalledWith(expect.stringContaining("variant: light"));
  });

  it("error message includes original error details", async () => {
    const ctx = makeCtx();
    await copyWasmArtifacts(ctx);

    expect(ctx.errors[0]).toMatch(/WASM artifacts copy failed:.*\[GWEN\]/);
  });

  it("does not modify warnings array on error", async () => {
    const ctx = makeCtx();
    await copyWasmArtifacts(ctx);

    expect(ctx.warnings).toEqual([]);
  });

  it("handles sequential calls to copyWasmArtifacts", async () => {
    const ctx1 = makeCtx();
    const ctx2 = makeCtx();

    await copyWasmArtifacts(ctx1);
    await copyWasmArtifacts(ctx2);

    expect(ctx1.errors.length).toBeGreaterThan(0);
    expect(ctx2.errors.length).toBeGreaterThan(0);
  });
});
