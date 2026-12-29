/**
 * `gwen add <plugin>` when a kit of the game already brings the plugin: the real command, with the
 * real npm and a registry of this machine.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertNoLinkOut,
  serveNpmPackage,
  writePackage,
  type NpmRegistry,
} from "../npm-registry.js";
import { releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const define = (name: string, body = "", imports = "", setup = "") =>
  `import { defineGwenModule } from "@gwenjs/kit/module";\n${imports}export default defineGwenModule({ meta: { name: "${name}" }, ${body} setup() {${setup}} });\n`;
const kit = (name: string, slot: string, brings: string) =>
  define(
    name,
    `modules: () => ({ "${slot}": brought() }),`,
    `import brought from "${brings}/module";\n`,
  );

const PAD = define("@me/pad");
const PACKAGES = {
  "@me/pad": PAD,
  "@me/controls": kit("@me/controls", "pad", "@me/pad"),
  "@me/platformer": kit("@me/platformer", "input", "@me/pad"),
  "@me/adventure": kit("@me/adventure", "my-controls", "@me/controls"),
  "@me/open": define("@me/open", "", "", "setInterval(() => {}, 1000);"),
  "@me/broken": define("@me/broken", "", "", 'throw new Error("no pad service");'),
};
const GENERATED = fileURLToPath(new URL("../.generated", import.meta.url));
const SCOPE = "npm_config_@me:registry";

/** The text of a config that lists the modules of these packages, as an author writes it. */
const list = (...packages: string[]) => {
  const names = packages.map((name) => name.slice(name.indexOf("/") + 1));
  return [
    ...packages.map((name, index) => `import ${names[index]} from "${name}/module";`),
    `export default { modules: [${names.map((name) => `${name}()`).join(", ")}] };\n`,
  ].join("\n");
};

let game: string;
let work: string;
let npm: NpmRegistry;
let registry: string;

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-"));
  registry = await useRegistry({ modules: [] });
  npm = await serveNpmPackage(work, {
    name: "@me/pad",
    version: "1.2.3",
    manifest: { type: "module", exports: { "./module": "./module.js" } },
    files: { "module.js": PAD },
  });
  process.env[SCOPE] = npm.url;
});

afterEach(async () => {
  delete process.env[SCOPE];
  await npm.close();
  await releaseRegistry(registry);
  await fs.rm(work, { recursive: true, force: true });
  await fs.rm(game, { recursive: true, force: true });
});

const read = (file: string) => fs.readFile(path.join(game, file), "utf8");

/**
 * Runs `gwen add @me/pad` in a game with this config. The kits are packages of the folder `kits`, as
 * npm links them. The game has no link to the packages of the cli, which npm would remove: Node finds
 * them above the game.
 */
async function add(
  config: string,
  dependencies: Record<string, string>,
  files: Record<string, string> = {},
) {
  await fs.mkdir(GENERATED, { recursive: true });
  game = await fs.mkdtemp(path.join(GENERATED, "add-"));
  await fs.mkdir(path.join(game, "node_modules/@me"), { recursive: true });
  const linked: Record<string, string> = {};
  for (const [name, code] of Object.entries(PACKAGES)) {
    const folder = `kits/${name.slice("@me/".length)}`;
    await writePackage(path.join(game, folder), {
      name,
      version: "1.0.0",
      manifest: { type: "module", exports: { "./module": "./module.js" } },
      files: { "module.js": code },
    });
    await fs.symlink(path.join(game, folder), path.join(game, "node_modules", name), "dir");
    if (name !== "@me/pad") linked[name] = `file:${folder}`;
  }
  const manifest = { type: "module", dependencies: { ...linked, ...dependencies } };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
  for (const [name, text] of Object.entries({ ...files, "gwen.config.ts": config })) {
    await fs.mkdir(path.dirname(path.join(game, name)), { recursive: true });
    await fs.writeFile(path.join(game, name), text);
  }
  await assertNoLinkOut(game);
  const { code, out, error } = await runGwen(game, "add", "@me/pad");
  return { code, said: out + error, config: await read("gwen.config.ts") };
}

const INSTALLED = { "@me/pad": "^1.0.0" };

it("the guard of these tests refuses a link that goes out of the game", async () => {
  game = path.join(work, "game");
  await fs.mkdir(path.join(game, "kits"), { recursive: true });
  await fs.symlink(path.join(game, "kits"), path.join(game, "inside"), "dir");
  await expect(assertNoLinkOut(game)).resolves.toBeUndefined();

  await fs.symlink(work, path.join(game, "kits/outside"), "dir");
  await expect(assertNoLinkOut(game)).rejects.toThrow("kits/outside goes out of");
});

describe("gwen add of a plugin that a kit brings", { timeout: 60_000 }, () => {
  it.each([
    {
      brought: "by a kit",
      config: list("@me/platformer"),
      line: "platformer({ modules: { input: { /* options */ } } })",
    },
    {
      brought: "by a kit of a kit, in a slot with a dash",
      config: list("@me/adventure"),
      line: 'adventure({ modules: { "my-controls": { modules: { pad: { /* options */ } } } } })',
    },
  ])("$brought: shows how to set it, and changes nothing", async ({ config, line }) => {
    const result = await add(config, INSTALLED);

    expect(result.config).toBe(config);
    expect(result.said).toContain(line);
    expect(result.code).toBe(0);
    expect(npm.requests).toEqual([]);
  });

  it("by two kits: shows a line for each one", async () => {
    const config = list("@me/platformer", "@me/controls");

    const { said, ...result } = await add(config, INSTALLED);

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("platformer({ modules: { input: { /* options */ } } })");
    expect(said).toContain("controls({ modules: { pad: { /* options */ } } })");
  });

  it("installs the plugin that the package.json of the game does not list", async () => {
    const config = list("@me/platformer");

    const { said, ...result } = await add(config, {});

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("platformer({ modules: { input: { /* options */ } } })");
    expect(JSON.parse(await read("package.json"))).toHaveProperty(
      ["dependencies", "@me/pad"],
      "^1.2.3",
    );
  });

  it.each([
    { and: "the setup of a module throws", config: list("@me/platformer", "@me/broken") },
    { and: "a module leaves a timer", config: list("@me/platformer", "@me/open") },
    {
      and: "the author gave the kit another name",
      config: 'import kit from "@me/platformer/module";\nexport default { modules: [kit()] };\n',
      name: "kit",
    },
  ])("shows the line when $and", async ({ config, name = "platformer" }) => {
    const { said, ...result } = await add(config, INSTALLED);

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain(` ${name}({ modules: { input: { /* options */ } } })`);
  });

  it("keeps the entry of a plugin that the game lists too", async () => {
    const config = list("@me/pad", "@me/platformer");

    const { said, ...result } = await add(config, INSTALLED);

    expect(result).toEqual({ code: 0, config });
    expect(said).not.toContain("/* options */");
  });

  it("by a module of the game: names it, and shows no line", async () => {
    const config = "export default { modules: [] };\n";
    const local = kit("my-kit", "pad", "@me/pad");

    const { said, ...result } = await add(config, INSTALLED, { "src/modules/my-kit.ts": local });

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("my-kit");
    expect(said).not.toContain("/* options */");
  });

  it.each([
    { which: "no kit brings", config: "export default { modules: [] };\n" },
    {
      which: "the game took out of its kit",
      config: list("@me/platformer").replace(
        "platformer()",
        "platformer({ modules: { input: false } })",
      ),
    },
    { which: "no kit brings, with a module that leaves a timer", config: list("@me/open") },
  ])("writes in the config a plugin that $which, as before", async (start) => {
    const { code, config } = await add(start.config, {});

    expect(code).toBe(0);
    expect(config).toMatch(/^import pad from ['"]@me\/pad\/module['"]/m);
    expect(config).toMatch(/modules: \[\s*pad\(\)/);
  });
});
