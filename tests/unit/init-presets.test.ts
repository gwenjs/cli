/**
 * `gwen init` reads the modules to install from a registry preset.
 *
 * The registry client is real: a fresh cache file stands in for the network
 * (see `tests/registry-fixture.ts`).
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runCommand } from "citty";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initCommand } from "../../src/commands/init/index.js";
import { isRecord } from "../../src/core/types/guards.js";
import { ExitCode } from "../../src/utils/constants.js";
import { flags } from "../flags.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

let registryDir: string;
let work: string;
let originalCwd: string;

beforeEach(async () => {
  originalCwd = process.cwd();
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-init-presets-"));
  process.chdir(work);
});

afterEach(async () => {
  process.chdir(originalCwd);
  vi.restoreAllMocks();
  await releaseRegistry(registryDir);
  await fs.rm(work, { recursive: true, force: true });
});

async function scaffold(args: { modules?: string; preset?: string } = {}): Promise<string> {
  await runCommand(initCommand, { rawArgs: ["game", ...flags({ modules: "", ...args })] });
  return path.join(work, "game");
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

async function dependencies(dir: string): Promise<Record<string, unknown>> {
  const pkg: unknown = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8"));
  if (!isRecord(pkg) || !isRecord(pkg.dependencies)) throw new Error(`${dir} has no dependencies`);
  return pkg.dependencies;
}

const inputEntry = entry("input", {
  npm: "@gwenjs/input",
  provides: ["input"],
  version: "^0.1.0",
});

describe("gwen init presets", () => {
  it("init with a registry whose preset lists no input writes no @gwenjs/input", async () => {
    registryDir = await useRegistry({
      presets: [{ name: "default", modules: ["@fixture/alpha"] }],
      modules: [entry("alpha", { version: "^0.4.0" }), inputEntry],
    });
    const project = await scaffold();
    const hits: string[] = [];
    for (const file of await walk(project)) {
      if ((await fs.readFile(file, "utf8")).includes("@gwenjs/input")) hits.push(file);
    }
    expect(hits.map((f) => path.relative(project, f))).toEqual([]);
    const config = await fs.readFile(path.join(project, "gwen.config.ts"), "utf8");
    expect(config).toContain("@fixture/alpha");
  });

  it("init writes the registry range of each preset module", async () => {
    registryDir = await useRegistry({
      presets: [{ name: "default", modules: ["@fixture/alpha", "@fixture/beta"] }],
      modules: [
        entry("alpha", { version: "^0.4.0" }),
        entry("beta", { version: "~2.3.4" }),
        entry("gamma"),
      ],
    });
    const project = await scaffold({ modules: "@fixture/gamma" });
    const deps = await dependencies(project);
    expect({
      alpha: deps["@fixture/alpha"],
      beta: deps["@fixture/beta"],
      gamma: deps["@fixture/gamma"],
    }).toEqual({ alpha: "^0.4.0", beta: "~2.3.4", gamma: "^1.2.3" });
  });

  it("init installs the modules of the preset named by --preset", async () => {
    registryDir = await useRegistry({
      presets: [
        { name: "default", modules: ["@fixture/alpha"] },
        { name: "tiny", modules: ["@fixture/beta"] },
      ],
      modules: [entry("alpha", { version: "^0.4.0" }), entry("beta", { version: "^2.0.0" })],
    });
    const project = await scaffold({ preset: "tiny" });
    const deps = await dependencies(project);
    expect(Object.keys(deps).filter((n) => n.startsWith("@fixture/"))).toEqual(["@fixture/beta"]);
  });

  it("init exits with the validation code and lists the preset names when --preset is unknown", async () => {
    registryDir = await useRegistry({
      presets: [{ name: "default", modules: ["@fixture/alpha"] }],
      modules: [entry("alpha")],
    });
    const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`exit ${String(code)}`);
    });
    const errors: string[] = [];
    const { logger } = await import("../../src/utils/logger.js");
    vi.spyOn(logger, "error").mockImplementation((...a: unknown[]) => {
      errors.push(a.map(String).join(" "));
    });
    const outcome = await scaffold({ preset: "nope" }).then(
      () => "scaffolded",
      (e: Error) => e.message,
    );
    expect(outcome).toBe(`exit ${ExitCode.ERROR_VALIDATION}`);
    expect(exit).toHaveBeenCalledWith(ExitCode.ERROR_VALIDATION);
    expect(errors.join("\n")).toContain('"nope"');
    expect(errors.join("\n")).toContain("default");
  });

  it("init installs no preset module when the registry has no default preset", async () => {
    registryDir = await useRegistry({ modules: [entry("alpha"), inputEntry] });
    const project = await scaffold();
    const config = await fs.readFile(path.join(project, "gwen.config.ts"), "utf8");
    const block = /modules: \[([^\]]*)\]/.exec(config);
    expect(block?.[1]?.trim()).toBe("");
  });

  it("init scaffolds the game without the input system when no module provides input", async () => {
    registryDir = await useRegistry({
      presets: [{ name: "default", modules: ["@fixture/alpha"] }],
      modules: [entry("alpha")],
    });
    const project = await scaffold();
    const systems = await fs.readdir(path.join(project, "src", "systems"));
    const scene = await fs.readFile(path.join(project, "src", "scenes", "GameScene.ts"), "utf8");
    expect({ systems: systems.sort(), sceneUsesInput: scene.includes("InputSystem") }).toEqual({
      systems: ["Collision.ts", "Movement.ts", "Render.ts", "Spawn.ts"],
      sceneUsesInput: false,
    });
  });

  it("init lists a module once when the preset and --modules both name it", async () => {
    registryDir = await useRegistry({
      presets: [{ name: "default", modules: ["@gwenjs/input"] }],
      modules: [inputEntry],
    });
    const project = await scaffold({ modules: "@gwenjs/input" });
    const config = await fs.readFile(path.join(project, "gwen.config.ts"), "utf8");
    expect(config.split("@gwenjs/input").length - 1).toBe(1);
    const systems = await fs.readdir(path.join(project, "src", "systems"));
    expect(systems).toContain("Input.ts");
  });

  it("init falls back to the bundled preset when the network is down", async () => {
    registryDir = await useRegistry({ modules: [] });
    await fs.rm(process.env["GWEN_REGISTRY_CACHE_PATH"] ?? "", { force: true });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    try {
      const project = await scaffold();
      const deps = await dependencies(project);
      expect(deps["@gwenjs/input"]).toBe("^0.1.0");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
