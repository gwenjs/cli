/**
 * `gwen init my-game --preset platformer-2d`, with the kit as its repository holds it today: the
 * game is the `template/` folder of the kit. The kit is published in the registry of the stack, and
 * the real command reads it there. The CI of the kit builds and plays that same folder.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { inStack, publishToStack, stack } from "../stack-registry.js";

const run = promisify(execFile);
const KIT = "@gwenjs/platformer-2d";
const BIN = path.resolve(import.meta.dirname, "../../bin.js");

/** Every file under `dir`: its text, or the bytes of a picture in base64. */
async function read(dir: string): Promise<Record<string, string>> {
  const items = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  const files = items
    .filter((item) => !item.isDirectory())
    .map((item) => path.join(item.parentPath, item.name));
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        path.relative(dir, file),
        await fs.readFile(file, file.endsWith(".png") ? "base64" : "utf8"),
      ]),
    ),
  );
}

describe.runIf(inStack)("gwen init with the preset of the platformer kit", () => {
  let root: string;
  let registryDir: string | undefined;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-init-platformer-"));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (registryDir !== undefined) await releaseRegistry(registryDir);
    registryDir = undefined;
    await fs.rm(root, { recursive: true, force: true });
  });

  it("writes every file of the template of the kit, and changes only the name of the game", async () => {
    const kit = path.join(root, "kit");
    const from = ["--branch", "integration/hooks", "https://github.com/gwenjs/platformer-2d"];
    await run("git", ["clone", "--quiet", "--depth", "1", ...from, kit]);
    // The registry can hold the kit already: each run publishes its own version.
    const version = `0.0.${Date.now()}`;
    const manifest: unknown = JSON.parse(await fs.readFile(path.join(kit, "package.json"), "utf8"));
    await fs.writeFile(
      path.join(kit, "package.json"),
      JSON.stringify(Object.assign({}, manifest, { version })),
    );
    await publishToStack(kit);

    registryDir = await useRegistry({
      presets: [{ name: "platformer-2d", modules: [], template: { npm: KIT, version } }],
      modules: [],
    });
    vi.stubEnv("npm_config_@gwenjs:registry", stack);
    vi.stubEnv("npm_config_cache", path.join(root, "npm-cache"));
    vi.stubEnv("GWEN_CLI_FORCE_JITI", "1");
    await run(process.execPath, [BIN, "init", "my-game", "--preset", "platformer-2d"], {
      cwd: root,
    });

    const { _gitignore: gitignore, ...template } = await read(path.join(kit, "template"));
    const pkg = template["package.json"];
    const named = pkg?.replace('"name": "my-platformer"', '"name": "my-game"');
    expect(named).not.toBe(pkg);
    expect(await read(path.join(root, "my-game"))).toEqual({
      ...template,
      ".gitignore": gitignore,
      "package.json": named,
    });
  }, 60_000);
});
