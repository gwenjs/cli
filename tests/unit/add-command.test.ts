/**
 * Unit tests for the `add` command — registry validation and install behaviour.
 *
 * Tests that addCommand validates modules against the registry and delegates
 * install/config-write to the correct utilities (mocked here).
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runCommand } from "citty";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { vi, type MockInstance } from "vitest";
import { addCommand } from "../../src/commands/add.js";
import { logger } from "../../src/utils/logger.js";

vi.mock("../../src/utils/module-registry.js", () => ({
  getModules: vi.fn().mockResolvedValue([
    {
      name: "physics2d",
      displayName: "Physics 2D",
      description: "Rapier-based 2D physics engine",
      npm: "@gwenjs/physics2d",
      repo: "gwenjs/physics2d",
      website: "",
      category: "Physics",
      type: "official",
      deprecated: false,
      compatibility: { gwen: ">=0.1.0" },
    },
  ]),
}));

vi.mock("../../src/utils/package-manager.js", async (load) => {
  const { fakeInstall } = await import("../fake-install.js");
  return {
    ...(await load<typeof import("../../src/utils/package-manager.js")>()),
    runInstall: vi.fn((names: string[]) => fakeInstall(names)),
  };
});

vi.mock("../../src/utils/config-writer.js", () => ({
  appendModuleToConfig: vi.fn().mockResolvedValue(undefined),
  readConfiguredModules: vi.fn().mockResolvedValue([]),
}));

/** The command ends the process, with the code 0. */
async function add(module: string): Promise<void> {
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${String(code)}`);
  });
  await expect(runCommand(addCommand, { rawArgs: [module] })).rejects.toThrow("exit 0");
}

describe("addCommand — registry validation", () => {
  let warnSpy: MockInstance<typeof logger.warn>;
  let project: string;

  beforeEach(async () => {
    // Not the cli, which lists @gwenjs/physics2d and not what it needs.
    project = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-"));
    vi.spyOn(process, "cwd").mockReturnValue(project);
    warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    await fs.rm(project, { recursive: true, force: true });
  });

  it("does not warn when the module is listed in the registry", async () => {
    await add("@gwenjs/physics2d");

    const warnCalls = warnSpy.mock.calls.map((c) => String(c[0]));
    expect(warnCalls.some((msg) => msg.includes("not in the GWEN module registry"))).toBe(false);
  });

  it("warns when the module is not found in the registry", async () => {
    await add("@gwenjs/unknown-pkg");

    const warnCalls = warnSpy.mock.calls.map((c) => String(c[0]));
    expect(warnCalls.some((msg) => msg.includes("not in the GWEN module registry"))).toBe(true);
  });

  it("still installs the module even when not in registry", async () => {
    const { runInstall } = await import("../../src/utils/package-manager.js");

    await add("@gwenjs/unknown-pkg");

    expect(runInstall).toHaveBeenCalledWith(["@gwenjs/unknown-pkg"], { dev: false });
  });
});
