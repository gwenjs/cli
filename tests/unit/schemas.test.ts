/**
 * Unit tests for the config the CLI loads through @gwenjs/app/resolve.
 */

import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moduleValueName } from "@gwenjs/kit/module";
import { ENGINE_DEFAULTS } from "@gwenjs/schema";
import { loadGwenConfig } from "../../src/core/config.js";
import { linkInstalledPackage, makeTmpDir, writeConfig } from "../utils.js";

/** Runs the call and hands back what it threw, so a failure is an assertion about the outcome. */
async function settle<T>(call: Promise<T>): Promise<{ value?: T; error?: unknown }> {
  try {
    return { value: await call };
  } catch (error: unknown) {
    return { error };
  }
}

describe("loadGwenConfig resolves through @gwenjs/app", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTmpDir();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("resolves defaults from a minimal config", async () => {
    writeConfig(dir, "export default {};", "gwen.config.ts");
    const loaded = await settle(loadGwenConfig(dir));
    expect(loaded.error).toBeUndefined();
    expect(loaded.value?.config.engine).toEqual({
      ...ENGINE_DEFAULTS,
      targetFPS: 0,
      physicsHz: 60,
      maxCatchupSteps: 4,
      variant: "light",
    });
    expect(loaded.value?.config.modules).toEqual([]);
  });

  it("keeps the engine values the config sets", async () => {
    writeConfig(
      dir,
      "export default { engine: { maxEntities: 7000, targetFPS: 120 } };",
      "gwen.config.ts",
    );
    const loaded = await settle(loadGwenConfig(dir));
    expect(loaded.error).toBeUndefined();
    expect(loaded.value?.config.engine.maxEntities).toBe(7000);
    expect(loaded.value?.config.engine.targetFPS).toBe(120);
    expect(loaded.value?.config.engine.maxDeltaSeconds).toBe(ENGINE_DEFAULTS.maxDeltaSeconds);
  });

  it("derives engine.variant from a module listed bare", async () => {
    writeConfig(
      dir,
      "import physics3d from '@gwenjs/physics3d/module'\nexport default { modules: [physics3d] };",
      "gwen.config.ts",
    );
    linkInstalledPackage(dir, "@gwenjs/physics3d");
    const loaded = await settle(loadGwenConfig(dir));
    expect(loaded.error).toBeUndefined();
    expect(loaded.value?.config.engine.variant).toBe("physics3d");
    expect(loaded.value?.config.modules.map(moduleValueName)).toEqual(["@gwenjs/physics3d"]);
  });

  it("derives engine.variant from a module imported as a value", async () => {
    writeConfig(
      dir,
      "import physics3d from '@gwenjs/physics3d/module'\nexport default { modules: [physics3d()] };",
      "gwen.config.ts",
    );
    linkInstalledPackage(dir, "@gwenjs/physics3d");
    const loaded = await settle(loadGwenConfig(dir));
    expect(loaded.error).toBeUndefined();
    expect(loaded.value?.config.engine.variant).toBe("physics3d");
  });

  it("returns a config without the legacy rootDir and dev fields", async () => {
    writeConfig(dir, "export default {};", "gwen.config.ts");
    const loaded = await settle(loadGwenConfig(dir));
    expect(loaded.error).toBeUndefined();
    expect(loaded.value?.config).toBeDefined();
    expect(loaded.value?.config).not.toHaveProperty("rootDir");
    expect(loaded.value?.config).not.toHaveProperty("dev");
  });
});
