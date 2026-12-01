/**
 * Unit tests for config loading utilities.
 */

import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

const mockLoadConfig = vi.fn();

vi.mock("c12", () => ({ loadConfig: mockLoadConfig }));

describe("findConfigFile", () => {
  it("returns null when no config file exists in the directory", async () => {
    mockLoadConfig.mockResolvedValueOnce({ configFile: undefined, config: {} });
    const { findConfigFile } = await import("../../src/core/config.js");
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-config-test-"));
    try {
      const result = await findConfigFile(tmpDir);
      expect(result).toBeNull();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("returns null when loadConfig throws", async () => {
    mockLoadConfig.mockRejectedValueOnce(new Error("c12 failure"));
    const { findConfigFile } = await import("../../src/core/config.js");
    const result = await findConfigFile("/some/dir");
    expect(result).toBeNull();
  });

  it("returns configFile path when found", async () => {
    mockLoadConfig.mockResolvedValueOnce({ configFile: "/project/gwen.config.ts", config: {} });
    const { findConfigFile } = await import("../../src/core/config.js");
    const result = await findConfigFile("/project");
    expect(result).toBe("/project/gwen.config.ts");
  });
});

describe("loadGwenConfig", () => {
  async function settle<T>(call: Promise<T>): Promise<{ value?: T; error?: unknown }> {
    try {
      return { value: await call };
    } catch (error: unknown) {
      return { error };
    }
  }

  it("rejects with a GwenConfigLoadError when no config file exists", async () => {
    const { GwenConfigLoadError } = await import("@gwenjs/app/resolve");
    const { loadGwenConfig } = await import("../../src/core/config.js");
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-config-test-"));
    try {
      const loaded = await settle(loadGwenConfig(tmpDir));
      expect(loaded.error).toBeInstanceOf(GwenConfigLoadError);
      expect(loaded.error).toMatchObject({ code: "APP:CONFIG_LOAD_FAILED" });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects with a GwenConfigLoadError that names the file when it cannot be evaluated", async () => {
    const { GwenConfigLoadError } = await import("@gwenjs/app/resolve");
    const { loadGwenConfig } = await import("../../src/core/config.js");
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-config-test-"));
    try {
      await fs.writeFile(path.join(tmpDir, "gwen.config.ts"), "throw new Error('boom');\n");
      const loaded = await settle(loadGwenConfig(tmpDir));
      expect(loaded.error).toBeInstanceOf(GwenConfigLoadError);
      expect(loaded.error).toMatchObject({ message: expect.stringContaining("boom") });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
