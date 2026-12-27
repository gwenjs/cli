/**
 * Unit tests for config validation and CLI argument helpers
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GwenAppConfigError } from "@gwenjs/app/resolve";
import { loadGwenConfig } from "../../src/core/config.js";
import { isValidName } from "../../src/utils/validation.js";
import { parsePort } from "../../src/utils/args.js";
import { linkInstalledPackage, makeTmpDir, writeConfig } from "../utils.js";

/** Runs the call and hands back what it threw, so a failure is an assertion about the outcome. */
async function settle<T>(call: Promise<T>): Promise<{ value?: T; error?: unknown }> {
  try {
    return { value: await call };
  } catch (error: unknown) {
    return { error };
  }
}

describe("CLI config validation through @gwenjs/app", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  /**
   * One fresh directory per load: the config loader caches a module by its path.
   * `installed` are packages the project has in its node_modules.
   */
  function load(source: string, installed: readonly string[] = []) {
    const dir = makeTmpDir();
    dirs.push(dir);
    writeConfig(dir, source, "gwen.config.ts");
    for (const name of installed) linkInstalledPackage(dir, name);
    return settle(loadGwenConfig(dir));
  }

  it("maxEntities 0 rejects with APP:CONFIG_INVALID naming engine.maxEntities", async () => {
    const loaded = await load("export default { engine: { maxEntities: 0 } };");
    expect(loaded.error).toBeInstanceOf(GwenAppConfigError);
    expect(loaded.error).toMatchObject({
      code: "APP:CONFIG_INVALID",
      message: expect.stringContaining(
        '"engine.maxEntities" expected an integer in [1, 2000000], received 0',
      ),
    });
  });

  it("maxEntities 2000001 rejects and the bounds 1 and 2000000 load", async () => {
    const over = await load("export default { engine: { maxEntities: 2000001 } };");
    expect(over.error).toMatchObject({ code: "APP:CONFIG_INVALID" });
    const low = await load("export default { engine: { maxEntities: 1 } };");
    expect(low.error).toBeUndefined();
    expect(low.value?.config.engine.maxEntities).toBe(1);
    const high = await load("export default { engine: { maxEntities: 2000000 } };");
    expect(high.error).toBeUndefined();
    expect(high.value?.config.engine.maxEntities).toBe(2000000);
  });

  it("targetFPS 500 rejects with APP:CONFIG_INVALID naming engine.targetFPS", async () => {
    const loaded = await load("export default { engine: { targetFPS: 500 } };");
    expect(loaded.error).toBeInstanceOf(GwenAppConfigError);
    expect(loaded.error).toMatchObject({
      code: "APP:CONFIG_INVALID",
      message: expect.stringContaining(
        '"engine.targetFPS" expected 0 or a number in [1, 300], received 500',
      ),
    });
  });

  it("targetFPS 0 loads as no limit, and 0.5 and -1 reject", async () => {
    const none = await load("export default { engine: { targetFPS: 0 } };");
    expect(none.error).toBeUndefined();
    expect(none.value?.config.engine.targetFPS).toBe(0);
    for (const value of [0.5, -1]) {
      const below = await load(`export default { engine: { targetFPS: ${value} } };`);
      expect(below.error).toMatchObject({ code: "APP:CONFIG_INVALID" });
    }
  });

  it("targetFPS 300 loads and 301 rejects", async () => {
    const at = await load("export default { engine: { targetFPS: 300 } };");
    expect(at.error).toBeUndefined();
    expect(at.value?.config.engine.targetFPS).toBe(300);
    const over = await load("export default { engine: { targetFPS: 301 } };");
    expect(over.error).toMatchObject({ code: "APP:CONFIG_INVALID" });
  });

  it("a variant that disagrees with the declared modules rejects with APP:CONFIG_CONFLICT", async () => {
    const loaded = await load(
      "import physics3d from '@gwenjs/physics3d/module'\n" +
        "export default { modules: [physics3d], engine: { variant: 'light' } };",
      ["@gwenjs/physics3d"],
    );
    expect(loaded.error).toMatchObject({
      code: "APP:CONFIG_CONFLICT",
      message: expect.stringContaining('"engine.variant"'),
    });
  });

  it("loadGwenConfig returns the resolved config and the absolute path", async () => {
    const loaded = await load("export default { engine: { maxEntities: 321 } };");
    expect(loaded.error).toBeUndefined();
    expect(loaded.value?.config.engine.maxEntities).toBe(321);
    const configPath = loaded.value?.configPath ?? "";
    expect(path.isAbsolute(configPath)).toBe(true);
    expect(path.basename(configPath)).toBe("gwen.config.ts");
    expect(fs.existsSync(configPath)).toBe(true);
  });
});

describe("isValidName", () => {
  it("accepts simple kebab-case names", () => {
    expect(isValidName("my-game")).toBe(true);
    expect(isValidName("my-plugin")).toBe(true);
    expect(isValidName("my-module-v2")).toBe(true);
  });

  it("accepts names starting with digits", () => {
    expect(isValidName("game2d")).toBe(true);
    expect(isValidName("3d-engine")).toBe(true);
  });

  it("rejects path separators", () => {
    expect(isValidName("../evil")).toBe(false);
    expect(isValidName("foo/bar")).toBe(false);
    expect(isValidName("foo\\bar")).toBe(false);
  });

  it("rejects double-dot sequences", () => {
    expect(isValidName("..")).toBe(false);
    expect(isValidName("../../etc/passwd")).toBe(false);
  });

  it("rejects empty or whitespace-only names", () => {
    expect(isValidName("")).toBe(false);
    expect(isValidName("   ")).toBe(false);
  });

  it("rejects names with uppercase letters", () => {
    expect(isValidName("MyGame")).toBe(false);
  });
});

describe("parsePort", () => {
  it("parses valid port numbers", () => {
    expect(parsePort(3000)).toBe(3000);
    expect(parsePort("8080")).toBe(8080);
    expect(parsePort(65535)).toBe(65535);
    expect(parsePort(1024)).toBe(1024);
  });

  it("throws for ports below 1024", () => {
    expect(() => parsePort(80)).toThrow("Port must be between 1024 and 65535");
    expect(() => parsePort(0)).toThrow();
  });

  it("throws for ports above 65535", () => {
    expect(() => parsePort(65536)).toThrow("Port must be between 1024 and 65535");
  });

  it("throws for non-integer values", () => {
    expect(() => parsePort(3000.5)).toThrow();
    expect(() => parsePort("abc")).toThrow();
  });
});
