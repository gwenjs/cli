/**
 * A game in which `gwen add` runs in the process of the test, at a terminal.
 *
 * Real: the kits and the reader of gwen. Stood in for: the terminal, and the package manager. A test
 * file that imports this has to mock `runInstall` of `src/utils/package-manager.js`.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCommand } from "citty";
import { consola } from "consola";
import { afterEach, beforeEach, vi } from "vitest";
import { addCommand } from "../src/commands/add.js";
import { logger } from "../src/utils/logger.js";
import { runInstall } from "../src/utils/package-manager.js";
import { writePackage } from "./npm-registry.js";
import { KIT, optionalPackages } from "./optional-kits.js";
import { releaseRegistry, useRegistry } from "./registry-fixture.js";

const GENERATED = fileURLToPath(new URL("./.generated/add", import.meta.url));
export const CONFIG = "export default { modules: [] };\n";

export let game: string;
let registry: string;
export let said: string;

/** Writes the packages of `names`, and lists them. */
export async function install(names: string[]): Promise<void> {
  const file = path.join(game, "package.json");
  const manifest = JSON.parse(await fs.readFile(file, "utf8"));
  for (const spec of names) {
    const name = spec.replace(/(?<!^)@.*$/, "");
    const found = optionalPackages.find((each) => each.name === name);
    if (found === undefined) throw new Error(`no ${name}`);
    await writePackage(path.join(game, "node_modules", name), found);
    manifest.dependencies[name] = "^1.0.0";
  }
  await fs.writeFile(file, JSON.stringify(manifest));
}

beforeEach(async () => {
  await fs.mkdir(GENERATED, { recursive: true });
  game = await fs.mkdtemp(path.join(GENERATED, "add-optional-"));
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  await fs.writeFile(path.join(game, "package.json"), '{ "type": "module", "dependencies": {} }');
  registry = await useRegistry({ modules: [] });
  said = "";
  for (const level of ["info", "warn", "error", "success"] as const) {
    vi.spyOn(logger, level).mockImplementation((...parts: unknown[]) => {
      said += `${parts.join(" ")}\n`;
    });
  }
  vi.mocked(runInstall).mockImplementation(install);
  vi.spyOn(process, "cwd").mockReturnValue(game);
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${String(code)}`);
  });
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(runInstall).mockReset();
  Reflect.deleteProperty(process.stdin, "isTTY");
  await releaseRegistry(registry);
  await fs.rm(game, { recursive: true, force: true });
});

/** Runs `gwen add` to its end, and gives how it ends. */
export async function add(module = KIT, ...more: string[]): Promise<string> {
  const end: unknown = await runCommand(addCommand, { rawArgs: [module, ...more] }).catch(
    (error: unknown) => error,
  );
  return end instanceof Error ? end.message : "no exit";
}
export const answer = (...values: string[][]) => {
  const prompt = vi.spyOn(consola, "prompt");
  for (const value of values) prompt.mockResolvedValueOnce(value);
  return prompt;
};
export const installs = () => vi.mocked(runInstall).mock.calls.map(([names]) => names);
export const config = () => fs.readFile(path.join(game, "gwen.config.ts"), "utf8");
