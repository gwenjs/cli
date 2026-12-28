/**
 * `gwen init` with a preset that names a template: the project is the `template/` folder of an
 * npm package. The `npm` is real, and installs a fixture package from a registry on this machine.
 */

import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { consola } from "consola";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { initCommand } from "../../src/commands/init/index.js";
import { ExitCode } from "../../src/utils/constants.js";
import { logger } from "../../src/utils/logger.js";
import {
  serveNpmPackage,
  writePackage,
  type FixturePackage,
  type NpmRegistry,
} from "../npm-registry.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

const CONFIG = `import { defineConfig } from "@gwenjs/app";
import input from "@gwenjs/input/module";

export default defineConfig({
  modules: [input()],
});
`;
const PICTURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
const PACKAGE_JSON = {
  name: "kit-template",
  private: true,
  scripts: { dev: "gwen dev" },
  dependencies: { "@gwenjs/input": "~0.1.7" },
};
const TEMPLATE = {
  "template/package.json": JSON.stringify(PACKAGE_JSON),
  "template/gwen.config.ts": CONFIG,
  "template/src/scenes/Level1.ts": "export const level = 1;\n",
  "template/src/assets/hero.png": PICTURE,
};
const kit = (files: FixturePackage["files"]): FixturePackage => ({
  name: "@acme/kit",
  version: "0.1.3",
  files: { "index.js": "export {};\n", ...files },
});

let root: string;
let work: string;
let tmp: string;
let registryDir: string;
let npm: NpmRegistry | undefined;
let errors: string[];
let prompt: MockInstance<typeof consola.prompt>;
let originalCwd: string;

/** Every path under `dir`, folders left out. */
async function walk(dir: string): Promise<string[]> {
  const items = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  return items
    .filter((item) => !item.isDirectory())
    .map((item) => path.relative(dir, path.join(item.parentPath, item.name)))
    .sort();
}

const init = (args: { modules?: string; preset?: string } = {}) =>
  initCommand.run({
    args: { name: "game", preset: "platformer", ...args },
    cmd: initCommand,
    rawArgs: [],
  });

/** Runs `init` and gives the exit code of the process it asks for. */
const exitCodeOf = (run: Promise<void>) =>
  run.then(
    () => "no exit",
    (error: Error) => error.message,
  );

const route = (url: string, scope = "@acme") => vi.stubEnv(`npm_config_${scope}:registry`, url);

async function serve(files: FixturePackage["files"]): Promise<NpmRegistry> {
  npm = await serveNpmPackage(await fs.mkdtemp(path.join(root, "pack-")), kit(files));
  route(npm.url);
  return npm;
}

beforeEach(async () => {
  originalCwd = process.cwd();
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gwen-init-template-")));
  work = path.join(root, "work");
  tmp = path.join(root, "tmp");
  await fs.mkdir(work);
  await fs.mkdir(tmp);
  process.chdir(work);
  registryDir = await useRegistry({
    presets: [
      { name: "default", modules: ["@gwenjs/input"] },
      { name: "platformer", modules: [], template: { npm: "@acme/kit", version: "^0.1.0" } },
    ],
    modules: [
      entry("input", { npm: "@gwenjs/input", provides: ["input"], version: "^0.1.0" }),
      entry("alpha", { version: "^0.4.0" }),
      entry("beta"),
    ],
  });
  // The temporary folders of `init` go to a folder of this test, and npm starts with no cache.
  vi.stubEnv("TMPDIR", tmp);
  vi.stubEnv("NODE_DISABLE_COMPILE_CACHE", "1"); // npm would write its own cache there.
  vi.stubEnv("npm_config_cache", path.join(root, "npm-cache"));
  errors = [];
  vi.spyOn(logger, "error").mockImplementation((...a: unknown[]) => {
    errors.push(a.map(String).join(" "));
  });
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${String(code)}`);
  });
  prompt = vi.spyOn(consola, "prompt").mockResolvedValue([]);
});

afterEach(async () => {
  process.chdir(originalCwd);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await npm?.close();
  npm = undefined;
  await releaseRegistry(registryDir);
  await fs.rm(root, { recursive: true, force: true });
});

describe("gwen init with a template", () => {
  it("writes the template of the package, changes only the name, and asks nothing", async () => {
    await serve(TEMPLATE);
    await init();
    const game = path.join(work, "game");
    expect(await walk(game)).toEqual([
      "gwen.config.ts",
      "package.json",
      "src/assets/hero.png",
      "src/scenes/Level1.ts",
    ]);
    expect(JSON.parse(await fs.readFile(path.join(game, "package.json"), "utf8"))).toEqual({
      ...PACKAGE_JSON,
      name: "game",
    });
    expect(await fs.readFile(path.join(game, "gwen.config.ts"), "utf8")).toBe(CONFIG);
    expect(new Uint8Array(await fs.readFile(path.join(game, "src/assets/hero.png")))).toEqual(
      PICTURE,
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(await fs.readdir(tmp)).toEqual([]);
  });

  it("adds the modules of --modules to the config and to the dependencies, and keeps the range the template gives", async () => {
    await serve(TEMPLATE);
    await init({ modules: "@fixture/alpha,@fixture/beta,@gwenjs/input" });
    const game = path.join(work, "game");
    const pkg: unknown = JSON.parse(await fs.readFile(path.join(game, "package.json"), "utf8"));
    expect(pkg).toHaveProperty("dependencies", {
      "@gwenjs/input": "~0.1.7",
      "@fixture/alpha": "^0.4.0",
      "@fixture/beta": "^1.2.3",
    });
    const config = await fs.readFile(path.join(game, "gwen.config.ts"), "utf8");
    expect(config).toContain('import alpha from "@fixture/alpha/module"');
    expect(config).toContain("modules: [beta(), alpha(), input()]");
  });

  it("writes in a folder that exists and is empty", async () => {
    await serve(TEMPLATE);
    await fs.mkdir(path.join(work, "game"));
    await init();
    expect(await walk(path.join(work, "game"))).toContain("src/scenes/Level1.ts");
  });

  it("refuses a folder that is not empty, before any request, and leaves it as it is", async () => {
    const { requests } = await serve(TEMPLATE);
    await fs.mkdir(path.join(work, "game"));
    await fs.writeFile(path.join(work, "game", "notes.txt"), "mine");
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_VALIDATION}`);
    expect(errors).toEqual([
      '[GWEN:init] The folder "game" is not empty. Choose another name, or empty it first.',
    ]);
    expect(await walk(work)).toEqual(["game/notes.txt"]);
    expect(requests).toEqual([]);
  });

  it("says which package it could not read when the network is cut, and writes nothing", async () => {
    const server = await serve(TEMPLATE);
    await server.close();
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_UNKNOWN}`);
    expect(errors).toEqual([
      '[GWEN:init] Could not use the template of the preset "platformer": npm install @acme/kit@^0.1.0 failed (ECONNREFUSED). Nothing was written.',
    ]);
    expect(await fs.readdir(work)).toEqual([]);
    expect(await fs.readdir(tmp)).toEqual([]);
  }, 30_000);

  it("refuses a package that has no template, and writes nothing", async () => {
    await serve({});
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_UNKNOWN}`);
    expect(errors).toEqual([
      '[GWEN:init] Could not use the template of the preset "platformer": @acme/kit@^0.1.0 has no template/package.json. Nothing was written.',
    ]);
    expect(await fs.readdir(work)).toEqual([]);
    expect(await fs.readdir(tmp)).toEqual([]);
  });

  it("writes nothing when a module cannot be added to the config of the template", async () => {
    await serve({ ...TEMPLATE, "template/gwen.config.ts": "export default {};\n" });
    expect(await exitCodeOf(init({ modules: "@fixture/alpha" }))).toBe(
      `exit ${ExitCode.ERROR_UNKNOWN}`,
    );
    expect(errors.join("\n")).toContain("Could not find 'modules: ['");
    expect(await fs.readdir(work)).toEqual([]);
    expect(await fs.readdir(tmp)).toEqual([]);
  });

  it("removes a project that it could only write in part", async () => {
    await serve(TEMPLATE);
    vi.spyOn(fs, "cp").mockImplementation(async (_source, target) => {
      await fs.mkdir(String(target));
      await fs.writeFile(path.join(String(target), "package.json"), "{}");
      throw new Error("ENOSPC: no space left on device");
    });
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_UNKNOWN}`);
    expect(errors.join("\n")).toContain("ENOSPC");
    expect(await fs.readdir(work)).toEqual([]);
    expect(await fs.readdir(tmp)).toEqual([]);
  });

  it("a preset without a template writes the starter game, with no request to npm", async () => {
    const { requests } = await serve(TEMPLATE);
    await init({ preset: "default", modules: "" });
    const files = await walk(path.join(work, "game"));
    expect(files).toHaveLength(23);
    expect(files).toContain("src/scenes/MenuScene.ts");
    expect(requests).toEqual([]);
  });
});

/**
 * The registry of the stack harness, from the `.npmrc` it writes: the CI runs the tests in it.
 * `pnpm test` hides `npm_config_@gwenjs:registry` from its script, so npm is asked.
 */
const stack = execFileSync("npm", ["config", "get", "@gwenjs:registry"], {
  encoding: "utf8",
}).trim();

describe.runIf(stack.startsWith("http://127.0.0.1:"))("on the registry of the stack", () => {
  it("writes the template of a package published there", async () => {
    const name = "@gwenjs/init-template-fixture";
    const version = `0.1.${Date.now()}`;
    const source = path.join(root, "published");
    await writePackage(source, { ...kit(TEMPLATE), name, version });
    const user = { name: `init-${Date.now()}`, password: "fixture-password" };
    const response = await fetch(`${stack}-/user/org.couchdb.user:${user.name}`, {
      method: "PUT",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ ...user, email: "fixture@example.com" }),
    });
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null || !("token" in body)) {
      throw new Error(`the stack registry gave no token: ${response.status}`);
    }
    const userconfig = path.join(root, "publish.npmrc");
    const auth = `${stack.replace("http:", "")}:_authToken=${String(body.token)}`;
    await fs.writeFile(userconfig, `${auth}\n@gwenjs:registry=${stack}\n`);
    await promisify(execFile)(
      "npm",
      ["publish", "--ignore-scripts", "--registry", stack, "--userconfig", userconfig],
      { cwd: source },
    );
    const data = {
      fetchedAt: Date.now(),
      data: {
        version: "1",
        generatedAt: "2026-12-28T00:00:00.000Z",
        presets: [{ name: "platformer", modules: [], template: { npm: name, version } }],
        modules: [],
      },
    };
    await fs.writeFile(path.join(registryDir, "modules.json"), JSON.stringify(data));

    route(stack, "@gwenjs");
    await init();
    expect(await walk(path.join(work, "game"))).toContain("src/scenes/Level1.ts");
    expect(await fs.readdir(tmp)).toEqual([]);
  });
});
