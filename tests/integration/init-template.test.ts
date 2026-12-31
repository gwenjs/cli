/**
 * `gwen init` with a preset that names a template: the project is the `template/` folder of an
 * npm package. The `npm` is real, and installs a fixture package from a registry on this machine.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runCommand } from "citty";
import { consola } from "consola";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { initCommand } from "../../src/commands/init/index.js";
import { ExitCode } from "../../src/utils/constants.js";
import { logger } from "../../src/utils/logger.js";
import {
  serveNpmPackage,
  serveSilence,
  writePackage,
  type FixturePackage,
  type NpmRegistry,
} from "../npm-registry.js";
import { flags } from "../flags.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";
import { inStack, publishToStack, stack } from "../stack-registry.js";

const CONFIG = `import { defineConfig } from "@gwenjs/app";
import input from "@gwenjs/input/module";

export default defineConfig({
  modules: [input()],
});
`;
const GITIGNORE = "node_modules\ndist\n";
const PICTURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
const PACKAGE_JSON = {
  name: "kit-template",
  private: true,
  scripts: { dev: "gwen dev" },
  dependencies: { "@gwenjs/input": "~0.1.7" },
};
const TEMPLATE = {
  "template/package.json": JSON.stringify(PACKAGE_JSON),
  "template/_gitignore": GITIGNORE,
  "template/gwen.config.ts": CONFIG,
  "template/src/scenes/Level1.ts": "export const level = 1;\n",
  "template/src/assets/hero.png": PICTURE,
};
/** Enough files for a signal to arrive while they are written. */
const BIG_TEMPLATE = {
  ...TEMPLATE,
  ...Object.fromEntries(
    Array.from({ length: 3000 }, (_, i) => [
      `template/src/levels/${i}.ts`,
      `export default ${i};\n`,
    ]),
  ),
};
const kit = (files: FixturePackage["files"]): FixturePackage => ({
  name: "@acme/kit",
  version: "0.1.3",
  manifest: {
    // Nothing of the package runs, and a peer that no registry has is not asked for.
    scripts: { install: "node mark.cjs" },
    hasInstallScript: true,
    peerDependencies: { "@acme/not-published": "^1.0.0" },
  },
  files: {
    "mark.cjs": "require('node:fs').writeFileSync(process.env.INIT_TEMPLATE_MARK, '')",
    ...files,
  },
});

let root: string;
let work: string;
let tmp: string;
let registryDir: string;
let npm: NpmRegistry | undefined;
let errors: string[];
let command: ChildProcess | undefined;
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

async function init(args: { modules?: string; preset?: string } = {}): Promise<void> {
  await runCommand(initCommand, { rawArgs: ["game", ...flags({ preset: "platformer", ...args })] });
}

/** The temporary folders of `init`: another tool can write its own in `tmp`. */
const ours = async () =>
  (await fs.readdir(tmp)).filter((file) => file.startsWith("gwen-template-"));

/** How many files `dir` holds. Files can come and go meanwhile. */
const count = async (dir: string) => (await walk(dir).catch(() => [])).length;

/** Waits for `ready` while the command runs. */
async function until(ready: () => Promise<boolean>): Promise<void> {
  while (!(await ready())) {
    if (command?.exitCode !== null) throw new Error("the command ended too early");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** Starts the real command in its own process. Gives its end. */
function startInit(): Promise<unknown> {
  const bin = path.join(originalCwd, "bin.js");
  command = spawn(process.execPath, [bin, "init", "game", "--preset", "platformer"], {
    env: { ...process.env, GWEN_CLI_FORCE_JITI: "1" },
    stdio: "ignore",
  });
  return once(command, "exit");
}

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
      {
        name: "with-alpha",
        modules: ["@fixture/alpha"],
        template: { npm: "@acme/kit", version: "^0.1.0" },
      },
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
  vi.stubEnv("INIT_TEMPLATE_MARK", path.join(root, "install-script-ran"));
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
  command?.kill("SIGKILL");
  command = undefined;
  process.chdir(originalCwd);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await npm?.close();
  npm = undefined;
  await releaseRegistry(registryDir);
  await fs.rm(root, { recursive: true, force: true });
});

describe("gwen init with a template", () => {
  it("writes the template, changes only the name and the Node of package.json, writes _gitignore as .gitignore, and asks nothing", async () => {
    await serve(TEMPLATE);
    await init();
    const game = path.join(work, "game");
    expect(await walk(game)).toEqual([
      ".gitignore",
      "gwen.config.ts",
      "package.json",
      "src/assets/hero.png",
      "src/scenes/Level1.ts",
    ]);
    expect(JSON.parse(await fs.readFile(path.join(game, "package.json"), "utf8"))).toEqual({
      ...PACKAGE_JSON,
      name: "game",
      engines: { node: "^22.18.0 || >=24.3.0" },
    });
    expect(await fs.readFile(path.join(game, "gwen.config.ts"), "utf8")).toBe(CONFIG);
    expect(await fs.readFile(path.join(game, ".gitignore"), "utf8")).toBe(GITIGNORE);
    expect(new Uint8Array(await fs.readFile(path.join(game, "src/assets/hero.png")))).toEqual(
      PICTURE,
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(await fs.readdir(root)).not.toContain("install-script-ran");
    expect(await fs.readdir(tmp)).toEqual([]);
  });

  it.each([{ node: ">=26" }, { pnpm: ">=10" }])(
    "keeps the engines of the template, %j",
    async (engines) => {
      await serve({
        ...TEMPLATE,
        "template/package.json": JSON.stringify({ engines, ...PACKAGE_JSON }),
      });
      await init();
      const pkg = JSON.parse(await fs.readFile(path.join(work, "game/package.json"), "utf8"));
      expect(pkg).toHaveProperty("engines", engines);
      expect(Object.keys(pkg)).toEqual(["engines", ...Object.keys(PACKAGE_JSON)]);
    },
  );

  it("gives the Node to a template whose engines are null", async () => {
    await serve({
      ...TEMPLATE,
      "template/package.json": JSON.stringify({ ...PACKAGE_JSON, engines: null }),
    });
    await init();
    const pkg = JSON.parse(await fs.readFile(path.join(work, "game/package.json"), "utf8"));
    expect(pkg).toHaveProperty("engines", { node: "^22.18.0 || >=24.3.0" });
  });

  it("writes a template that has no _gitignore as it is", async () => {
    const { "template/_gitignore": _, ...files } = TEMPLATE;
    await serve(files);
    await init();
    expect(await walk(path.join(work, "game"))).toEqual([
      "gwen.config.ts",
      "package.json",
      "src/assets/hero.png",
      "src/scenes/Level1.ts",
    ]);
  });

  it("names the package manager of the lock file of the template, and no workspace", async () => {
    await fs.writeFile(path.join(work, "package.json"), '{ "workspaces": ["game"] }');
    await fs.writeFile(path.join(work, "pnpm-lock.yaml"), "");
    await serve({ ...TEMPLATE, "template/yarn.lock": "" });
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});

    await init();

    const said = info.mock.calls.join("\n");
    expect(said).toContain("    yarn install\n");
    expect(said).not.toContain("workspace");
  });

  it("keeps the name of a _gitignore that is not at the root of the template", async () => {
    await serve({ ...TEMPLATE, "template/src/_gitignore": "*.log\n" });
    await init();
    const files = await walk(path.join(work, "game"));
    expect(files.filter((file) => file.endsWith("gitignore"))).toEqual([
      ".gitignore",
      "src/_gitignore",
    ]);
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

  it("adds the modules of the preset to the template", async () => {
    await serve(TEMPLATE);
    await init({ preset: "with-alpha" });
    const game = path.join(work, "game");
    const pkg: unknown = JSON.parse(await fs.readFile(path.join(game, "package.json"), "utf8"));
    expect(pkg).toHaveProperty("dependencies", {
      "@gwenjs/input": "~0.1.7",
      "@fixture/alpha": "^0.4.0",
    });
    expect(await fs.readFile(path.join(game, "gwen.config.ts"), "utf8")).toContain(
      "modules: [alpha(), input()]",
    );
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
      '[GWEN:init] "game" exists and is not an empty folder. Choose another name, or empty it first.',
    ]);
    expect(await walk(work)).toEqual(["game/notes.txt"]);
    expect(requests).toEqual([]);
  });

  it("refuses a file that has the name of the project", async () => {
    await serve(TEMPLATE);
    await fs.writeFile(path.join(work, "game"), "mine");
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_VALIDATION}`);
    expect(errors).toEqual([
      '[GWEN:init] "game" exists and is not an empty folder. Choose another name, or empty it first.',
    ]);
    expect(await fs.readFile(path.join(work, "game"), "utf8")).toBe("mine");
  });

  it("says that npm did not start when it is not installed", async () => {
    vi.stubEnv("PATH", tmp);
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_UNKNOWN}`);
    expect(errors).toEqual([
      '[GWEN:init] Could not use the template of the preset "platformer": npm did not start (is it installed?). Nothing was written.',
    ]);
  });

  it("gives the code of the system when npm cannot be executed", async () => {
    await fs.writeFile(path.join(tmp, "npm"), "not a program", { mode: 0o644 });
    vi.stubEnv("PATH", tmp);
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_UNKNOWN}`);
    expect(errors).toEqual([
      '[GWEN:init] Could not use the template of the preset "platformer": npm install @acme/kit@^0.1.0 failed (EACCES). Nothing was written.',
    ]);
  });

  it("says which package it could not read when the network is cut, and writes nothing", async () => {
    const server = await serve(TEMPLATE);
    await server.close();
    vi.stubEnv("npm_config_loglevel", "silent"); // npm still has to say why.
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_UNKNOWN}`);
    expect(errors).toEqual([
      '[GWEN:init] Could not use the template of the preset "platformer": npm install @acme/kit@^0.1.0 failed (ECONNREFUSED). Nothing was written.',
    ]);
    expect(await fs.readdir(work)).toEqual([]);
    expect(await fs.readdir(tmp)).toEqual([]);
  }, 30_000);

  it.each([
    ["package.json", {}],
    ["gwen.config.ts", { "template/package.json": "{}" }],
  ])("refuses a package that has no template/%s, and writes nothing", async (missing, files) => {
    await serve(files);
    expect(await exitCodeOf(init())).toBe(`exit ${ExitCode.ERROR_UNKNOWN}`);
    expect(errors).toEqual([
      `[GWEN:init] Could not use the template of the preset "platformer": @acme/kit@^0.1.0 has no template/${missing}. Nothing was written.`,
    ]);
    expect(await fs.readdir(work)).toEqual([]);
    expect(await fs.readdir(tmp)).toEqual([]);
  });

  it.each([
    { how: "has no list", text: "export default {};\n" },
    {
      how: "uses the module in a condition",
      text: 'import alpha from "@fixture/alpha/module";\nexport default { modules: [...(dev ? [alpha()] : [])] };\n',
    },
  ])("writes nothing when the config of the template $how", async ({ text }) => {
    await serve({ ...TEMPLATE, "template/gwen.config.ts": text });
    expect(await exitCodeOf(init({ modules: "@fixture/alpha" }))).toBe(
      `exit ${ExitCode.ERROR_UNKNOWN}`,
    );
    expect(errors).toEqual([
      '[GWEN:init] Could not use the template of the preset "platformer": @fixture/alpha cannot be added, template/gwen.config.ts has no "modules: []" array that can take it. Nothing was written.',
    ]);
    expect(await fs.readdir(work)).toEqual([]);
    expect(await fs.readdir(tmp)).toEqual([]);
  });

  it("removes the temporary folder when the user stops the command while npm waits", async () => {
    const silent = await serveSilence();
    npm = silent;
    route(silent.url);
    const ended = startInit();
    await silent.asked;
    expect(await ours()).toHaveLength(1);
    command?.kill("SIGINT");
    await ended;
    expect(await ours()).toEqual([]);
    expect(await fs.readdir(work)).toEqual([]);
  }, 30_000);

  it("removes the temporary folder when the user stops the command while npm writes", async () => {
    await serve(BIG_TEMPLATE);
    const ended = startInit();
    await until(async () => {
      const [folder] = await ours();
      return folder !== undefined && (await count(path.join(tmp, folder))) > 100;
    });
    command?.kill("SIGINT"); // Only this process gets it: npm goes on by itself.
    await ended;
    expect(await ours()).toEqual([]);
    expect(await fs.readdir(work)).toEqual([]);
  }, 30_000);

  it("writes the whole project when the user stops the command during the copy", async () => {
    await serve(BIG_TEMPLATE);
    const ended = startInit();
    await until(async () => (await fs.readdir(work)).length > 0);
    command?.kill("SIGINT");
    await ended;
    expect(await count(path.join(work, "game"))).toBe(Object.keys(BIG_TEMPLATE).length);
    expect(await ours()).toEqual([]);
  }, 30_000);

  it("removes a project that it could only write in part", async () => {
    await serve(TEMPLATE);
    vi.spyOn(fsSync, "cpSync").mockImplementation((_source, target) => {
      fsSync.mkdirSync(target);
      fsSync.writeFileSync(path.join(String(target), "package.json"), "{}");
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

describe.runIf(inStack)("on the registry of the stack", () => {
  it("writes the template of a package published there", async () => {
    const name = "@gwenjs/init-template-fixture";
    const version = `0.1.${Date.now()}`;
    const source = path.join(root, "published");
    await writePackage(source, { ...kit(TEMPLATE), name, version });
    await publishToStack(source);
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
    const game = path.join(work, "game");
    expect(await walk(game)).toContain("src/scenes/Level1.ts");
    expect(await fs.readFile(path.join(game, ".gitignore"), "utf8")).toBe(GITIGNORE);
    expect(await fs.readdir(tmp)).toEqual([]);
  });
});
