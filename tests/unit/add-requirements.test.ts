/**
 * `gwen add` reads the contract of the module it installs and proposes registry providers.
 *
 * Real: the registry client (a fresh cache file), the config writer (a temp project).
 * Stood in for: the package manager (it would install from npm) and the confirmation prompt.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runCommand } from "citty";
import { consola } from "consola";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCommand } from "../../src/commands/add.js";
import { readConfiguredModules } from "../../src/utils/config-writer.js";
import { logger } from "../../src/utils/logger.js";
import { runInstall } from "../../src/utils/package-manager.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

vi.mock("../../src/utils/package-manager.js", async (load) => {
  const { fakeInstall } = await import("../fake-install.js");
  return {
    ...(await load<typeof import("../../src/utils/package-manager.js")>()),
    runInstall: vi.fn((names: string[]) => fakeInstall(names)),
  };
});

let registryDir: string;
let project: string;
let info: string[];
let prompt: ReturnType<typeof vi.spyOn>;

const CONFIG = `import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  modules: [
    '@fixture/present',
  ],
})
`;

beforeEach(async () => {
  project = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-"));
  await fs.writeFile(path.join(project, "gwen.config.ts"), CONFIG, "utf8");
  vi.spyOn(process, "cwd").mockReturnValue(project);
  info = [];
  vi.spyOn(logger, "info").mockImplementation((...a: unknown[]) => {
    info.push(a.map(String).join(" "));
  });
  vi.spyOn(logger, "warn").mockImplementation((...a: unknown[]) => {
    info.push(a.map(String).join(" "));
  });
  prompt = vi.spyOn(consola, "prompt").mockImplementation(async () => true);
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(runInstall).mockClear();
  Reflect.deleteProperty(process.stdin, "isTTY");
  await releaseRegistry(registryDir);
  await fs.rm(project, { recursive: true, force: true });
});

async function add(module: string, yes = false): Promise<void> {
  // The command ends the process.
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${String(code)}`);
  });
  const run = runCommand(addCommand, { rawArgs: yes ? [module, "--yes"] : [module] });
  await expect(run).rejects.toThrow("exit 0");
}

/** The modules of gwen.config.ts in order: string entries and imported module values. */
async function configuredModules(): Promise<string[]> {
  return readConfiguredModules({ configPath: path.join(project, "gwen.config.ts") });
}

const consumer = entry("consumer", { requires: { services: ["fixture:svc"] } });
const provider = entry("provider", { provides: ["fixture:svc"] });

describe("gwen add requirements", () => {
  it("add prints an unmet optional requirement as one info line", async () => {
    registryDir = await useRegistry({
      modules: [
        entry("sound", { requires: { optional: ["fixture:assets", "cameraManager"] } }),
        entry("assets", { provides: ["fixture:assets"] }),
      ],
    });
    await add("@fixture/sound");
    const lines = info.filter((l) => l.includes("optional"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("fixture:assets");
    expect(lines[0]).toContain("@fixture/assets");
    expect(lines[0]).not.toContain("cameraManager");
    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@fixture/sound"], { dev: false }]]);
  });

  it("add proposes nothing for a framework plugin requirement", async () => {
    registryDir = await useRegistry({
      modules: [
        entry("cam", {
          requires: { plugins: ["camera-core"], services: ["viewportManager"], optional: ["x"] },
        }),
        entry("decoy", { provides: ["camera-core"] }),
        entry("x-provider", { provides: ["x"] }),
      ],
    });
    await add("@fixture/cam");
    expect(info.filter((l) => l.includes("optional"))).toHaveLength(1);
    expect(prompt).not.toHaveBeenCalled();
    expect(info.join("\n")).not.toContain("camera-core");
    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@fixture/cam"], { dev: false }]]);
  });

  it("add --yes installs the single official provider", async () => {
    registryDir = await useRegistry({ modules: [consumer, provider] });
    await add("@fixture/consumer", true);
    expect(vi.mocked(runInstall).mock.calls).toEqual([
      [["@fixture/consumer", "@fixture/provider"], { dev: false }],
    ]);
    expect(prompt).not.toHaveBeenCalled();
    expect(await configuredModules()).toEqual([
      "@fixture/provider",
      "@fixture/consumer",
      "@fixture/present",
    ]);
  });

  it("add lists two providers and installs neither", async () => {
    registryDir = await useRegistry({
      modules: [consumer, provider, entry("provider-b", { provides: ["fixture:svc"] })],
    });
    await add("@fixture/consumer", true);
    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@fixture/consumer"], { dev: false }]]);
    const listed = info.join("\n");
    expect(listed).toContain("@fixture/provider");
    expect(listed).toContain("@fixture/provider-b");
    expect(await configuredModules()).toEqual(["@fixture/consumer", "@fixture/present"]);
  });

  it("add asks before installing the provider and installs nothing when declined", async () => {
    registryDir = await useRegistry({ modules: [consumer, provider] });
    prompt.mockImplementation(async () => false);
    await add("@fixture/consumer");
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@fixture/consumer"], { dev: false }]]);
  });

  it("add installs the provider after the prompt is confirmed", async () => {
    registryDir = await useRegistry({ modules: [consumer, provider] });
    await add("@fixture/consumer");
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runInstall).mock.calls).toEqual([
      [["@fixture/consumer", "@fixture/provider"], { dev: false }],
    ]);
  });

  it("add does not install a provider without --yes when stdin is not a terminal", async () => {
    registryDir = await useRegistry({ modules: [consumer, provider] });
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
    await add("@fixture/consumer");
    expect(prompt).not.toHaveBeenCalled();
    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@fixture/consumer"], { dev: false }]]);
    expect(info.join("\n")).toContain("--yes");
  });

  it("add proposes only the providers of services no configured module provides", async () => {
    const both = entry("both", { requires: { services: ["fixture:svc", "fixture:held"] } });
    const holder = entry("present", { provides: ["fixture:held"] });
    const other = entry("other-held", { provides: ["fixture:held"] });
    registryDir = await useRegistry({ modules: [both, provider, holder, other] });
    await add("@fixture/both", true);
    expect(vi.mocked(runInstall).mock.calls).toEqual([
      [["@fixture/both", "@fixture/provider"], { dev: false }],
    ]);
  });

  it("add installs a provider once when it provides two required services", async () => {
    const wide = entry("wide", { requires: { services: ["fixture:svc", "fixture:svc2"] } });
    const both = entry("provider", { provides: ["fixture:svc", "fixture:svc2"] });
    registryDir = await useRegistry({ modules: [wide, both] });
    await add("@fixture/wide", true);
    expect(vi.mocked(runInstall).mock.calls).toEqual([
      [["@fixture/wide", "@fixture/provider"], { dev: false }],
    ]);
  });

  it("add lists a single community provider and installs nothing extra", async () => {
    registryDir = await useRegistry({
      modules: [consumer, entry("provider", { provides: ["fixture:svc"], type: "community" })],
    });
    await add("@fixture/consumer", true);
    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@fixture/consumer"], { dev: false }]]);
    expect(info.join("\n")).toContain("@fixture/provider");
  });
});
