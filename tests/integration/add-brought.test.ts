/**
 * `gwen add <plugin>` when a kit of the game already brings the plugin: the real command, with the
 * real npm and a registry of this machine.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  "@me/sound": define("@me/sound"),
  "@me/broken": define("@me/broken", "", "", 'throw new Error("no pad service");'),
};
/** What a kit asks its game to install, as its `package.json` says it. */
const PEERS: Record<string, Record<string, string>> = {
  "@me/controls": { "@me/pad": "^1.0.0" },
  "@me/platformer": { "@me/pad": "^1.0.0" },
  "@me/adventure": { "@me/controls": "^1.0.0" },
};
const GENERATED = fileURLToPath(new URL("../.generated/add", import.meta.url));

/** The text of a config that lists the modules of these packages, as an author writes it. */
const list = (...packages: string[]) => {
  const names = packages.map((name) => name.slice(name.indexOf("/") + 1));
  return [
    ...packages.map((name, index) => `import ${names[index]} from "${name}/module";`),
    `export default { modules: [${names.map((name) => `${name}()`).join(", ")}] };\n`,
  ].join("\n");
};

let game: string;
/** The folder of the test: the game, or the workspace of the game. */
let top: string;
let work: string;
let npm: NpmRegistry;
let registry: string;

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-"));
  registry = await useRegistry({ modules: [] });
  const pad = (version: string) => ({
    name: "@me/pad",
    version,
    manifest: { type: "module", exports: { "./module": "./module.js" } },
    files: { "module.js": PAD },
  });
  const bell = { ...pad("1.0.0"), name: "@me/bell" };
  const controls = {
    name: "@me/controls",
    version: "1.0.0",
    manifest: { ...bell.manifest, gwen: { type: "kit" }, peerDependencies: PEERS["@me/controls"] },
    files: { "module.js": PACKAGES["@me/controls"] },
  };
  npm = await serveNpmPackage(work, pad("1.0.0"), pad("2.0.0"), bell, controls);
  vi.stubEnv("npm_config_@me:registry", npm.url);
  // Without these, npm asks the public registry, and writes in the cache of the user.
  vi.stubEnv("npm_config_audit", "false");
  vi.stubEnv("npm_config_update_notifier", "false");
  vi.stubEnv("npm_config_cache", path.join(work, "npm-cache"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await npm.close();
  await releaseRegistry(registry);
  await fs.rm(work, { recursive: true, force: true });
  await fs.rm(top, { recursive: true, force: true });
});

const read = (file: string) => fs.readFile(path.join(game, file), "utf8");
const listed = async (): Promise<unknown> => JSON.parse(await read("package.json")).dependencies;

interface AddOptions {
  files?: Record<string, string>;
  configFile?: string;
  /** The folder of the game that has the plugin in its `node_modules`. */
  padIn?: string;
  /** The packages that the game does not have. */
  absent?: readonly string[];
  /** What `gwen add` adds. */
  adds?: string;
  /** More fields of the `package.json` of the game. */
  manifest?: Record<string, unknown>;
  /** The `package.json` of the workspace of the game. Without it, the game is alone. */
  workspace?: Record<string, unknown>;
}

/**
 * Runs `gwen add @me/pad` in a game with this config. The kits are packages of the folder `kits`, as
 * npm links them. The game has no link to the packages of the cli, which npm would remove: Node finds
 * them above the game.
 */
async function add(
  config: string,
  dependencies: Record<string, string>,
  {
    files = {},
    configFile = "gwen.config.ts",
    padIn = ".",
    absent = [],
    adds = "@me/pad",
    manifest = {},
    workspace,
  }: AddOptions = {},
) {
  await fs.mkdir(GENERATED, { recursive: true });
  top = await fs.mkdtemp(path.join(GENERATED, "add-"));
  game = workspace === undefined ? top : path.join(top, "game");
  await fs.mkdir(path.join(game, "node_modules/@me"), { recursive: true });
  const linked: Record<string, string> = {};
  for (const [name, code] of Object.entries(PACKAGES)) {
    if (absent.includes(name)) continue;
    const folder = `kits/${name.slice("@me/".length)}`;
    await writePackage(path.join(game, folder), {
      name,
      version: "1.0.0",
      manifest: {
        type: "module",
        exports: { "./module": "./module.js" },
        peerDependencies: PEERS[name],
      },
      files: { "module.js": code },
    });
    const link = path.join(game, name === "@me/pad" ? padIn : ".", "node_modules", name);
    await fs.mkdir(path.dirname(link), { recursive: true });
    await fs.symlink(path.join(game, folder), link, "dir");
    if (name !== "@me/pad") linked[name] = `file:${folder}`;
  }
  const own = { type: "module", ...manifest, dependencies: { ...linked, ...dependencies } };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify(own));
  if (workspace !== undefined) {
    const root = { private: true, workspaces: ["game"], ...workspace };
    await fs.writeFile(path.join(top, "package.json"), JSON.stringify(root));
  }
  for (const [name, text] of Object.entries({ ...files, [configFile]: config })) {
    await fs.mkdir(path.dirname(path.join(game, name)), { recursive: true });
    await fs.writeFile(path.join(game, name), text);
  }
  await assertNoLinkOut(top);
  const { code, out, error } = await runGwen(game, "add", adds);
  return { code, said: out + error, config: await read(configFile) };
}

const INSTALLED = { "@me/pad": "^1.0.0" };

it("the guard of these tests refuses a link that goes out of the game", async () => {
  top = path.join(work, "game");
  game = top;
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
    expect(said).toContain("in one of these places");
  });

  it("installs the version that the kit runs, not the latest, and only once", async () => {
    const config = list("@me/platformer");

    const { said, ...result } = await add(config, {});

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("platformer({ modules: { input: { /* options */ } } })");
    expect(said).toContain('"@me/pad" is not in the GWEN module registry');
    const manifest = await read("package.json");
    expect(JSON.parse(manifest)).toHaveProperty(["dependencies", "@me/pad"], "^1.0.0");
    expect(JSON.parse(await read("node_modules/@me/pad/package.json")).version).toBe("1.0.0");

    npm.requests.length = 0;
    const again = await runGwen(game, "add", "@me/pad");

    expect(again.code).toBe(0);
    expect(await read("gwen.config.ts")).toBe(config);
    expect(await read("package.json")).toBe(manifest);
    expect(npm.requests).toEqual([]);
  });

  const inKit = JSON.stringify({
    name: "@me/platformer",
    version: "1.0.0",
    type: "module",
    exports: { "./module": "./module.js" },
    dependencies: { "@me/pad": "^1.0.0" },
  });
  const BROUGHT: { by: string; config: string; files: Record<string, string> }[] = [
    { by: "a kit", config: list("@me/platformer"), files: {} },
    {
      by: "a kit that depends on it",
      config: list("@me/platformer"),
      files: { "kits/platformer/package.json": inKit },
    },
    {
      by: "a module of the game",
      config: "export default { modules: [] };\n",
      files: { "src/modules/my-kit.ts": kit("my-kit", "pad", "@me/pad") },
    },
  ];
  const LISTED = [
    { where: "the root of the workspace", workspace: { devDependencies: INSTALLED } },
    { where: "the `peerDependencies` of the game", manifest: { peerDependencies: INSTALLED } },
  ];
  it.each(BROUGHT.flatMap((brought) => LISTED.map((listed) => ({ ...brought, ...listed }))))(
    "by $by: installs nothing when $where lists the plugin",
    async ({ config, where: _where, by: _by, ...options }) => {
      const { said, ...result } = await add(config, {}, options);

      expect(npm.requests).toEqual([]);
      expect(said).not.toContain("Installing");
      expect(result).toEqual({ code: 0, config });
      expect(JSON.parse(await read("package.json"))).not.toHaveProperty([
        "dependencies",
        "@me/pad",
      ]);
    },
  );

  it.each(BROUGHT)("by $by: installs the plugin that nothing lists", async ({ config, files }) => {
    const { said, ...result } = await add(config, {}, { files });

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("Installing @me/pad@1.0.0");
    const manifest: unknown = JSON.parse(await read("package.json"));
    expect(manifest).toHaveProperty(["dependencies", "@me/pad"], "^1.0.0");
  });

  it("stops with 1 when the install fails, and changes nothing", async () => {
    const config = list("@me/platformer");
    const manifest = JSON.stringify({
      name: "@me/pad",
      version: "1.0.1", // The registry does not have it.
      type: "module",
      exports: { "./module": "./module.js" },
    });

    const { said, ...result } = await add(
      config,
      {},
      {
        files: { "kits/pad/package.json": manifest },
      },
    );

    expect(result).toEqual({ code: 1, config });
    expect(said).toContain("Failed to install @me/pad");
    expect(said).not.toContain("/* options */");
    expect(await read("package.json")).not.toContain("@me/pad");
  });

  it.each([
    { and: "the setup of a module throws", config: list("@me/platformer", "@me/broken") },
    { and: "a module leaves a timer", config: list("@me/platformer", "@me/open") },
  ])("shows the line when $and", async ({ config }) => {
    const { said, ...result } = await add(config, INSTALLED);

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain(" platformer({ modules: { input: { /* options */ } } })");
  });

  const imported = (names: string, from = "@me/platformer/module") =>
    `import ${names} from "${from}";\n`;
  it.each([
    { how: "another name", head: imported("kit"), entry: "kit({})", call: "kit(" },
    {
      how: "`defineConfig`",
      head: `import { defineConfig } from "@gwenjs/app";\n${imported("kit")}`,
      entry: "kit()",
      call: "kit(",
      define: "defineConfig",
    },
    {
      how: "a name and a type",
      head: imported("kit, { type default as Options }"),
      entry: "kit()",
      call: "kit(",
    },
    { how: "no call", head: imported("kit"), entry: "kit", call: "kit(" },
    {
      how: "a constant",
      head: `${imported("kit")}const mine = kit();\n`,
      entry: "mine",
      call: "kit(",
    },
    {
      how: "a function of its own",
      head: `${imported("kit")}const make = () => kit();\n`,
      entry: "make()",
      call: "",
    },
    {
      how: "a function around the config that adds a module",
      head: `${imported("kit")}${imported("open", "@me/open/module")}const preset = ({ modules }) => ({ modules: [kit(), ...modules] });\n`,
      entry: "open()",
      call: "",
      define: "preset",
    },
    { how: "a condition", head: imported("kit"), entry: "true && kit()", call: "" },
    {
      how: "a path",
      head: imported("kit", "./kits/platformer/module.js"),
      entry: "kit()",
      call: "kit(",
    },
    { how: "`default as`", head: imported("{ default as kit }"), entry: "kit()", call: "kit(" },
    {
      how: "a comment above with an old import",
      head: `/*\n${imported("old")}modules: [old()]\n*/\n${imported("kit")}`,
      entry: "/* mine */ kit()",
      call: "kit(",
    },
    {
      how: "a list of its own, then another module",
      head: `${imported("kit")}${imported("open", "@me/open/module")}${imported("sound", "@me/sound/module")}const kits = [open(), kit()];\n`,
      entry: "...kits, sound()",
      call: "",
    },
  ])("names the kit as the author does, with $how", async ({ head, entry, call, define }) => {
    const object = `{ modules: [${entry}] }`;
    const config = `${head}export default ${define ? `${define}(${object})` : object};\n`;

    const { said, ...result } = await add(config, INSTALLED);

    expect(result).toEqual({ code: 0, config });
    const options = "{ modules: { input: { /* options */ } } }";
    const line = call === "" ? `${options}  // for @me/platformer` : `${call}${options})`;
    expect(said).toContain(`\n  ${line}\n`);
  });

  it.each([
    { how: "a constant", tail: "const config = OBJECT;\nexport default config;\n" },
    {
      how: "an exported constant",
      tail: "export const config = OBJECT;\nexport default config;\n",
    },
    { how: "`satisfies`", tail: "export default OBJECT satisfies object;\n" },
    { how: "`as`", tail: "export default (OBJECT as object);\n" },
    { how: "its own list", tail: "const modules = [kit()];\nexport default { modules };\n" },
  ])("names the kit in a config written with $how", async ({ tail }) => {
    const config = imported("kit") + tail.replace("OBJECT", "{ modules: [kit()] }");

    const { said, ...result } = await add(config, INSTALLED);

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("\n  kit({ modules: { input: { /* options */ } } })\n");
  });

  it("finds the version of a plugin that only its kit has, as pnpm installs it", async () => {
    const config = list("@me/adventure");

    const { said, ...result } = await add(config, {}, { padIn: "kits/controls" });

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("Installing @me/pad@1.0.0");
    expect(JSON.parse(await read("node_modules/@me/pad/package.json")).version).toBe("1.0.0");
  });

  describe("when the build refuses the game", () => {
    /** The `package.json` of a kit for the build: it reads what the game misses before it runs. */
    const kitThatNeeds = (peerDependencies: Record<string, string>, name = "platformer") => ({
      [`kits/${name}/package.json`]: JSON.stringify({
        name: `@me/${name}`,
        version: "1.0.0",
        type: "module",
        exports: { "./module": "./module.js" },
        gwen: { type: "kit" },
        peerDependencies,
      }),
    });
    const files = kitThatNeeds({ "@me/pad": "^1.0.0" });
    const config = list("@me/platformer");
    const PAD_ONLY = ["@me/pad"];

    type Case = Record<"state" | "range" | "installs", string> & { own: Record<string, string> };
    it.each<Case>([
      { state: "not listed", own: {}, range: "^1.0.0", installs: "@me/pad@^1.0.0" },
      {
        state: "listed and not on the disk",
        own: { "@me/pad": "~1.0.0" },
        range: "~1.0.0",
        installs: "what the game lists",
      },
    ])(
      "the plugin is $state: installs it, and shows how to set it",
      async ({ own, range, installs }) => {
        const { said, ...result } = await add(config, own, { files, absent: PAD_ONLY });

        expect(result).toEqual({ code: 0, config });
        expect(said).toContain(`Installing ${installs} …`);
        expect(said).toContain("platformer({ modules: { input: { /* options */ } } })");
        expect(await listed()).toHaveProperty(["@me/pad"], range);
        expect(JSON.parse(await read("node_modules/@me/pad/package.json")).version).toBe("1.0.0");
      },
    );

    it("listed and not on the disk, and the kit has another version: keeps the one of the game", async () => {
      const own = { "@me/pad": "^2.0.0" };

      const { said, ...result } = await add(config, own, { files, padIn: "kits/platformer" });

      expect(result).toEqual({ code: 1, config });
      expect(said).toContain("Installing what the game lists …");
      expect(said).toContain('load two copies of "@me/pad"');
      expect(await listed()).toHaveProperty(["@me/pad"], "^2.0.0");
    });

    it("for a kit that the config does not have: adds the plugin to the config", async () => {
      const empty = "export default { modules: [] };\n";

      const { code, said, config: after } = await add(empty, {}, { files, absent: PAD_ONLY });

      expect(after).toMatch(/modules: \[\s*pad\(\)/);
      expect(said).toContain("installed and registered");
      expect(code).toBe(0);
    });

    it.each([
      { state: "is missing, with its own plugin", absent: ["@me/controls", "@me/pad"] },
      { state: "misses its own plugin", absent: PAD_ONLY },
    ])("a kit of a kit $state: installs all, and shows how to set it", async ({ absent }) => {
      const adventure = list("@me/adventure");
      const { said, ...result } = await add(
        adventure,
        {},
        {
          files: {
            ...kitThatNeeds({ "@me/controls": "^1.0.0" }, "adventure"),
            ...(absent.includes("@me/controls") ? {} : kitThatNeeds(INSTALLED, "controls")),
          },
          absent,
          adds: "@me/controls",
        },
      );

      expect(result).toEqual({ code: 0, config: adventure });
      expect(said).toContain('adventure({ modules: { "my-controls": { /* options */ } } })');
      expect(await listed()).toHaveProperty(["@me/controls"]);
      expect(await listed()).toHaveProperty(["@me/pad"], "^1.0.0");
    });

    it("another package is missing too: installs the plugin, says what is left, at each run", async () => {
      const needs = { "@me/pad": "^1.0.0", "@me/bell": "^1.0.0" };

      const { said, ...result } = await add(
        config,
        {},
        { files: kitThatNeeds(needs), absent: PAD_ONLY },
      );

      expect(result).toEqual({ code: 1, config });
      expect(said).toContain("Installed: @me/pad. The config is unchanged.");
      expect(said).toContain('"@me/platformer" needs "@me/bell"');
      const manifest = await read("package.json");
      expect(JSON.parse(manifest)).toHaveProperty(["dependencies", "@me/pad"], "^1.0.0");

      npm.requests.length = 0;
      const again = await runGwen(game, "add", "@me/pad");

      expect(await read("gwen.config.ts")).toBe(config);
      expect(again.error + again.out).toContain('"@me/platformer" needs "@me/bell"');
      expect(again.code).toBe(1);
      expect(await read("package.json")).toBe(manifest);
      expect(npm.requests).toEqual([]);
    });

    it("another kit misses a package: does not write the plugin that a kit brings", async () => {
      const { said, ...result } = await add(config, INSTALLED, {
        files: { ...files, ...kitThatNeeds({ "@me/bell": "^1.0.0" }, "controls") },
      });

      expect(result).toEqual({ code: 1, config });
      expect(said).toContain('"@me/controls" needs "@me/bell"');
      expect(npm.requests).toEqual([]);
    });

    const PAD_2 = {
      "kits/pad/package.json": JSON.stringify({
        name: "@me/pad",
        version: "2.0.0",
        type: "module",
        exports: { "./module": "./module.js" },
      }),
    };
    it.each([
      { what: "the plugin", adds: "@me/pad", start: config, absent: [], needs: files },
      {
        what: "a plugin of the kit to add",
        adds: "@me/controls",
        start: list("@me/adventure"),
        absent: ["@me/controls"],
        needs: kitThatNeeds({ "@me/controls": "^1.0.0" }, "adventure"),
      },
    ])("$what is out of the range of its kit: changes it only with --yes", async (each) => {
      const own = { "@me/pad": "^2.0.0" };

      const { said, ...result } = await add(each.start, own, {
        files: { ...each.needs, ...PAD_2 },
        absent: each.absent,
        adds: each.adds,
      });

      expect(result).toEqual({ code: 1, config: each.start });
      expect(said).toMatch(/@me\/pad is in version 2\.0\.0, @me\/\S+ asks for \^1\.0\.0/);
      expect(said).toContain(`gwen add ${each.adds} --yes`);
      expect(await listed()).toHaveProperty(["@me/pad"], "^2.0.0");

      const accepted = await runGwen(game, "add", each.adds, "--yes");

      expect(accepted.code).toBe(0);
      expect(accepted.out + accepted.error).toContain("/* options */");
      expect(await listed()).toHaveProperty(["@me/pad"], "^1.0.0");
      expect(await read("gwen.config.ts")).toBe(each.start);
    });

    it("the config has another error: installs the plugin, and writes nothing", async () => {
      const off = config.replace("platformer()", "platformer({ modules: { input: false } })");

      const { said, ...result } = await add(off, {}, { files, absent: PAD_ONLY });

      expect(result).toEqual({ code: 1, config: off });
      expect(said).toContain("Installed: @me/pad. The config is unchanged.");
      expect(said).toContain("the slot is not optional");
    });

    it("for another plugin than the one to add: says it, and adds that one alone", async () => {
      const adds = "@me/bell";

      const {
        code,
        said,
        config: after,
      } = await add(config, {}, { files, absent: PAD_ONLY, adds });

      expect(said).toContain('"@me/platformer" needs "@me/pad"');
      expect(said).not.toContain("Installing @me/pad");
      expect(after).toMatch(/modules: \[\s*bell\(\)/);
      expect(code).toBe(0);
    });

    it("the kit itself, and another kit misses a package: installs what the first one needs", async () => {
      const others = kitThatNeeds({ "@me/bell": "^1.0.0" }, "controls");
      const adds = "@me/platformer";

      const { said, ...result } = await add(
        config,
        {},
        {
          files: { ...files, ...others },
          absent: PAD_ONLY,
          adds,
        },
      );

      expect(result).toEqual({ code: 0, config });
      expect(said).toContain('"@me/controls" needs "@me/bell"');
      expect(await listed()).toHaveProperty(["@me/pad"], "^1.0.0");
      expect(await listed()).not.toHaveProperty(["@me/bell"]);
    });

    it("the kit itself, as the build asks: installs what it misses", async () => {
      const adds = "@me/platformer";

      const { said, ...result } = await add(config, {}, { files, absent: PAD_ONLY, adds });

      expect(result).toEqual({ code: 0, config });
      expect(said).not.toContain("is not seen");
      expect(await listed()).toHaveProperty(["@me/pad"], "^1.0.0");
    });
  });

  it("installs nothing when the version of the kit is not found", async () => {
    // The kit does not have the name of its package, so its folder is not known.
    const files = { "kits/platformer/module.js": kit("platformer", "input", "@me/pad") };
    const config = list("@me/platformer");

    const { said, ...result } = await add(config, {}, { files, padIn: "kits/platformer" });

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("@me/pad is not installed");
    expect(await read("package.json")).not.toContain("@me/pad");
    expect(npm.requests).toEqual([]);
  });

  it("names a kit once when it has the plugin in two slots", async () => {
    const one = PACKAGES["@me/platformer"];
    const twice = one.replace('"input": brought()', '"input": brought(), "menu": brought()');

    const { said } = await add(list("@me/platformer"), INSTALLED, {
      files: { "kits/platformer/module.js": twice },
    });

    expect(said).toContain("brought by @me/platformer.");
    expect(said).toContain("menu: {");
    expect(said).toContain("input: {");
  });

  it("reads a gwen.config.js, and names it", async () => {
    const config = `${imported("kit")}export default { modules: [kit()] };\n`;

    const { said, ...result } = await add(config, INSTALLED, { configFile: "gwen.config.js" });

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("in gwen.config.js");
    expect(said).toContain("  kit({ modules: { input: { /* options */ } } })");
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

    const { said, ...result } = await add(config, INSTALLED, {
      files: { "src/modules/my-kit.ts": local },
    });

    expect(result).toEqual({ code: 0, config });
    expect(said).toContain("my-kit");
    expect(said).not.toContain("/* options */");
  });

  /** The kit works without the plugin, so the game can turn its slot off. */
  const OPTIONAL_INPUT = {
    "kits/platformer/module.js": define(
      "@me/platformer",
      'modules: () => ({ input: optionalModule(() => import("@me/pad/module").then((pad) => pad.default())) }),',
      'import { optionalModule } from "@gwenjs/kit/module";\n',
    ),
    "kits/platformer/package.json": JSON.stringify({
      name: "@me/platformer",
      version: "1.0.0",
      type: "module",
      exports: { "./module": "./module.js" },
      peerDependencies: { "@me/pad": "^1.0.0" },
      peerDependenciesMeta: { "@me/pad": { optional: true } },
    }),
  };
  it.each([
    { which: "no kit brings", config: "export default { modules: [] };\n" },
    {
      which: "the game took out of its kit",
      config: list("@me/platformer").replace(
        "platformer()",
        "platformer({ modules: { input: false } })",
      ),
      files: OPTIONAL_INPUT,
    },
    { which: "no kit brings, with a module that leaves a timer", config: list("@me/open") },
    {
      which: "a kit brings, in a config that throws after it started a timer",
      config: `${list("@me/platformer")}setInterval(() => {}, 1000);\nthrow new Error("not ready");\n`,
      says: "not ready",
    },
  ])("writes in the config a plugin that $which, as before", async (start) => {
    const { code, config, said } = await add(start.config, {}, { files: start.files });

    expect(code).toBe(0);
    expect(config).toMatch(/^import pad from ['"]@me\/pad\/module['"]/m);
    expect(config).toMatch(/modules: \[\s*pad\(\)/);
    expect(said).toContain(start.says ?? "installed and registered");
  });
});
