/**
 * A game scaffolded by the real `gwen init`, written inside the cli tree so that `@gwenjs/*` resolves
 * from the cli `node_modules` (no alias, no mock). The directory is gitignored.
 *
 * `@gwenjs/input` is not in package.json: the CI Stack job publishes and adds it (see ci.yml). Locally,
 * run the tests through the stack harness with `--publish https://github.com/gwenjs/input` and
 * `--cmd "pnpm add -D @gwenjs/input"`.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCommand } from "citty";
import { Project } from "ts-morph";
import { initCommand } from "../src/commands/init/index.js";
import { entry, releaseRegistry, useRegistry } from "./registry-fixture.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), ".generated");

export interface GeneratedGame {
  /** The generated project directory. */
  dir: string;
  /** Imports `src/<file>` of the generated project (same module instance for every caller). */
  load<T = Record<string, never>>(file: string): Promise<T>;
  /** Removes the project and the fixture registry. */
  dispose(): Promise<void>;
}

/** Runs `gwen init` with a registry whose default preset does (or does not) provide `input`. */
export async function generateGame({ input }: { input: boolean }): Promise<GeneratedGame> {
  await fs.mkdir(ROOT, { recursive: true });
  const parent = await fs.mkdtemp(path.join(ROOT, "game-"));
  const registryDir = await useRegistry({
    presets: [{ name: "default", modules: input ? ["@gwenjs/input"] : [] }],
    modules: [entry("input", { npm: "@gwenjs/input", provides: ["input"], version: "^0.1.0" })],
  });
  const cwd = process.cwd();
  try {
    process.chdir(parent);
    await runCommand(initCommand, { rawArgs: ["game", "--modules", ""] });
  } catch (error) {
    process.chdir(cwd);
    await releaseRegistry(registryDir);
    await fs.rm(parent, { recursive: true, force: true });
    throw error;
  }
  process.chdir(cwd);
  const dir = path.join(parent, "game");
  return {
    dir,
    load: (file) => import(/* @vite-ignore */ path.join(dir, "src", file)),
    async dispose() {
      await releaseRegistry(registryDir);
      await fs.rm(parent, { recursive: true, force: true });
    },
  };
}

/** The `tsc` diagnostics of the project at `dir`, as `TS<code> <file>:<line>`, in program order. */
export function diagnose(dir: string): string[] {
  const project = new Project({ tsConfigFilePath: path.join(dir, "tsconfig.json") });
  return project.getPreEmitDiagnostics().map((d) => {
    const file = d.getSourceFile();
    const where = file ? `${path.relative(dir, file.getFilePath())}:${d.getLineNumber()}` : "";
    return `TS${d.getCode()} ${where}`.trim();
  });
}
