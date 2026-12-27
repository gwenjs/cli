/**
 * `gwen doctor` asks the installed `@gwenjs/core` where its WASM files are (its `exports`), from the
 * project folder, and tells the truth: a healthy project passes, a project whose WASM files are gone fails.
 *
 * The project is scaffolded by the real `gwen init`; its `node_modules` is the cli one, where the stack
 * is installed.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHECKS, doctorCommand } from "../../src/commands/doctor.js";
import { generateGame, type GeneratedGame } from "../generated-game.js";

const CLI_MODULES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../node_modules",
);

const games: GeneratedGame[] = [];
const temps: string[] = [];
const cwd = process.cwd();

afterEach(async () => {
  process.chdir(cwd);
  vi.restoreAllMocks();
  while (games.length > 0) await games.pop()?.dispose();
  while (temps.length > 0) await fs.rm(temps.pop() ?? "", { recursive: true, force: true });
});

async function link(from: string, to: string, skip: (name: string) => boolean): Promise<void> {
  await fs.mkdir(to, { recursive: true });
  for (const name of await fs.readdir(from)) {
    if (!skip(name)) await fs.symlink(path.join(from, name), path.join(to, name));
  }
}

/** The project of `dir`, with the installed packages of the cli, but a `@gwenjs/core` that `trim` has cut. */
async function installWith(dir: string, trim: (core: string, coreDir: string) => Promise<void>) {
  const modules = path.join(dir, "node_modules");
  await link(CLI_MODULES, modules, (name) => name === "@gwenjs");
  await link(
    path.join(CLI_MODULES, "@gwenjs"),
    path.join(modules, "@gwenjs"),
    (name) => name === "core",
  );
  const real = await fs.realpath(path.join(CLI_MODULES, "@gwenjs", "core"));
  const copy = path.join(modules, "@gwenjs", "core");
  await fs.mkdir(copy);
  await trim(real, copy);
}

async function project(): Promise<string> {
  const game = await generateGame({ input: true });
  games.push(game);
  return game.dir;
}

/** Runs `gwen doctor` in `dir`. Resolves with the exit code the command asked for (0 when it did not exit). */
async function doctor(dir: string): Promise<number> {
  process.chdir(dir);
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${code}`);
  });
  try {
    await doctorCommand.run?.({ args: { _: [] }, cmd: doctorCommand, rawArgs: [] });
    return 0;
  } catch (error) {
    const exit = error instanceof Error ? /^exit (\d+)$/.exec(error.message) : null;
    if (!exit) throw error;
    return Number(exit[1]);
  }
}

async function wasmCheck(dir: string) {
  process.chdir(dir);
  const check = CHECKS.find((c) => c.name === "WASM binary");
  if (!check) throw new Error("no WASM check");
  return check.run();
}

describe("gwen doctor in a new project", () => {
  it("exits 0 when the project has its packages", { timeout: 120_000 }, async () => {
    const dir = await project();
    await fs.symlink(CLI_MODULES, path.join(dir, "node_modules"), "dir");
    expect(await doctor(dir)).toBe(0);
  });

  it(
    "exits 1 and says what to do when the WASM files of @gwenjs/core are gone",
    { timeout: 120_000 },
    async () => {
      const dir = await project();
      await installWith(dir, async (real, copy) => {
        // A copied package.json keeps the resolution inside this folder, not in the linked store.
        await link(real, copy, (name) => name === "wasm" || name === "package.json");
        await fs.copyFile(path.join(real, "package.json"), path.join(copy, "package.json"));
      });
      expect(await wasmCheck(dir)).toEqual({
        ok: false,
        message: expect.stringMatching(/gwen_core_bg\.wasm.*(install|reinstall)/s),
      });
      expect(await doctor(dir)).toBe(1);
    },
  );

  it("passes the WASM check on a real install and names the files it found", async () => {
    const dir = await project();
    await fs.symlink(CLI_MODULES, path.join(dir, "node_modules"), "dir");
    const result = await wasmCheck(dir);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("gwen_core_bg.wasm");
  });

  it("fails when @gwenjs/core is not installed in the project", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-doctor-"));
    temps.push(dir);
    const result = await wasmCheck(dir);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("@gwenjs/core is not installed");
  });

  it(
    "fails when the installed @gwenjs/core exports no WASM file",
    { timeout: 120_000 },
    async () => {
      const dir = await project();
      await installWith(dir, async (_real, copy) => {
        await fs.writeFile(
          path.join(copy, "package.json"),
          JSON.stringify({
            name: "@gwenjs/core",
            version: "0.0.0",
            exports: { "./package.json": "./package.json" },
          }),
        );
      });
      const result = await wasmCheck(dir);
      expect(result.ok).toBe(false);
      expect(result.message).toContain("exports no WASM file");
    },
  );
  it(
    "says to update when this @gwenjs/core does not export its package.json",
    { timeout: 120_000 },
    async () => {
      const dir = await project();
      await installWith(dir, async (_real, copy) => {
        await fs.writeFile(
          path.join(copy, "package.json"),
          JSON.stringify({
            name: "@gwenjs/core",
            version: "0.0.0",
            exports: { ".": "./index.js" },
          }),
        );
      });
      const result = await wasmCheck(dir);
      expect(result.ok).toBe(false);
      expect(result.message).toContain("does not say where its WASM is");
      expect(result.message).toContain("update @gwenjs/core");
    },
  );

  it("shows the real error when @gwenjs/core cannot be read", { timeout: 120_000 }, async () => {
    const dir = await project();
    await installWith(dir, async (_real, copy) => {
      await fs.writeFile(path.join(copy, "package.json"), "{ not json");
    });
    const result = await wasmCheck(dir);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("ERR_INVALID_PACKAGE_CONFIG");
    expect(result.message).not.toContain("not installed");
  });

  it("fails on a WASM file with no byte, and names it", { timeout: 120_000 }, async () => {
    const dir = await project();
    const empty = "./wasm/light/gwen_core_bg.wasm";
    await installWith(dir, async (real, copy) => {
      await link(real, copy, (name) => name === "wasm" || name === "package.json");
      await fs.copyFile(path.join(real, "package.json"), path.join(copy, "package.json"));
      await fs.cp(path.join(real, "wasm"), path.join(copy, "wasm"), { recursive: true });
      await fs.writeFile(path.join(copy, empty), "");
    });
    const result = await wasmCheck(dir);
    expect(result.ok).toBe(false);
    expect(result.message).toContain(empty);
    expect(result.message).not.toContain("physics2d");
  });
});
