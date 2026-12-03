/**
 * The `contract requirements satisfied` health check of `gwen doctor`.
 *
 * Real: the registry client (a fresh cache file), the config file read from a temp project.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKS } from "../../src/commands/doctor.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

let registryDir: string;
let project: string;

beforeEach(async () => {
  project = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-doctor-"));
  vi.spyOn(process, "cwd").mockReturnValue(project);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await releaseRegistry(registryDir);
  await fs.rm(project, { recursive: true, force: true });
});

async function writeConfig(modules: string[]): Promise<void> {
  const list = modules.map((m) => `    '${m}',`).join("\n");
  const src = `import { defineConfig } from '@gwenjs/app'\n\nexport default defineConfig({\n  modules: [\n${list}\n  ],\n})\n`;
  await fs.writeFile(path.join(project, "gwen.config.ts"), src, "utf8");
}

const check = () => CHECKS.find((c) => c.name === "contract requirements satisfied");

describe("doctor: contract requirements satisfied", () => {
  it("doctor lists unmet hard requirements with the module name", async () => {
    registryDir = await useRegistry({
      modules: [
        entry("consumer", { requires: { services: ["fixture:svc", "layerManager"] } }),
        entry("provider", { provides: ["fixture:svc"] }),
      ],
    });
    await writeConfig(["@fixture/consumer"]);
    expect(check(), "the check is registered").toBeDefined();
    const result = await check()!.run();
    expect(result.ok).toBe(false);
    expect(result.message).toContain("@fixture/consumer");
    expect(result.message).toContain("fixture:svc");
    expect(result.message).not.toContain("layerManager");
  });

  it("doctor passes when a configured module provides each hard service", async () => {
    registryDir = await useRegistry({
      modules: [
        entry("consumer", { requires: { services: ["fixture:svc"] } }),
        entry("provider", { provides: ["fixture:svc"] }),
      ],
    });
    await writeConfig(["@fixture/provider", "@fixture/consumer"]);
    expect(check(), "the check is registered").toBeDefined();
    const result = await check()!.run();
    expect(result).toMatchObject({ ok: true });
  });

  it("doctor skips a module that is not in the registry", async () => {
    registryDir = await useRegistry({ modules: [entry("other")] });
    await writeConfig(["@community/unknown"]);
    expect(check(), "the check is registered").toBeDefined();
    const result = await check()!.run();
    expect(result).toMatchObject({ ok: true });
  });

  it("doctor reports nothing to check when gwen.config.ts is absent", async () => {
    registryDir = await useRegistry({ modules: [] });
    expect(check(), "the check is registered").toBeDefined();
    const result = await check()!.run();
    expect(result).toEqual({ ok: true, message: "no module in gwen.config.ts to check" });
  });

  it("doctor ignores a registry module that is not in gwen.config.ts", async () => {
    registryDir = await useRegistry({
      modules: [
        entry("consumer", { requires: { services: ["fixture:svc"] } }),
        entry("provider", { provides: ["fixture:svc"] }),
        entry("other"),
      ],
    });
    await writeConfig(["@fixture/other"]);
    expect(check(), "the check is registered").toBeDefined();
    const result = await check()!.run();
    expect(result).toEqual({ ok: true, message: "1 module(s) checked" });
  });
});
