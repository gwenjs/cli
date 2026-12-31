/**
 * What `gwen add <kit>` asks and installs, for each problem of a package of the kit.
 *
 * Real: the folders of the packages and the reader of gwen. Stood in for: the package manager and
 * the terminal (`tests/integration/add-kit.test.ts` runs the real ones).
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runCommand } from "citty";
import { consola } from "consola";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCommand } from "../../src/commands/add.js";
import { logger } from "../../src/utils/logger.js";
import { runInstall } from "../../src/utils/package-manager.js";
import { writePackage } from "../npm-registry.js";
import { fakeInstall, moduleCode, type Published } from "../fake-install.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";

vi.mock("../../src/utils/package-manager.js", async (load) => ({
  ...(await load<typeof import("../../src/utils/package-manager.js")>()),
  runInstall: vi.fn(),
}));

const CONFIG = "export default { modules: [] };\n";
const LINES = `Write these lines in your config:

  import kit from "@me/kit/module";

  modules: [kit(), …]
`;

let game: string;
let registry: string;
let said: string;

beforeEach(async () => {
  game = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-kit-"));
  await fs.writeFile(path.join(game, "gwen.config.ts"), CONFIG);
  registry = await useRegistry({ modules: [] });
  said = "";
  for (const level of ["info", "warn", "error", "success"] as const) {
    vi.spyOn(logger, level).mockImplementation((...parts: unknown[]) => {
      said += `${parts.join(" ")}\n`;
    });
  }
  vi.spyOn(process, "cwd").mockReturnValue(game);
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${String(code)}`);
  });
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.mocked(runInstall).mockReset();
  Reflect.deleteProperty(process.stdin, "isTTY");
  await releaseRegistry(registry);
  await fs.rm(game, { recursive: true, force: true });
});

const manifestOf = (exports = { "./module": "./module.js" }) => ({ type: "module", exports });
const pad = (version: string, folder = ".") =>
  writePackage(path.join(game, folder, "node_modules/@me/pad"), {
    name: "@me/pad",
    version,
    manifest: manifestOf(),
    files: {},
  });

/** A game that has the kit, which asks for `@me/pad` in `^1.0.0`. It lists the pad as `spec`. */
async function gameWithKit(spec: string | undefined, { optional = false } = {}): Promise<void> {
  await writePackage(path.join(game, "node_modules/@me/kit"), {
    name: "@me/kit",
    version: "1.0.0",
    manifest: {
      ...manifestOf(),
      peerDependencies: { "@me/pad": "^1.0.0" },
      peerDependenciesMeta: { "@me/pad": { optional } },
    },
    files: { "module.js": moduleCode("@me/kit") },
  });
  const dependencies = { "@me/kit": "1.0.0", ...(spec === undefined ? {} : { "@me/pad": spec }) };
  await fs.writeFile(path.join(game, "package.json"), JSON.stringify({ dependencies }));
}

/** Runs `gwen add @me/kit` to its end, and gives how it ends. */
async function add(yes = false, dev = false): Promise<string> {
  const rawArgs = ["@me/kit", ...(yes ? ["--yes"] : []), ...(dev ? ["--dev"] : [])];
  const end: unknown = await runCommand(addCommand, { rawArgs }).catch((error: unknown) => error);
  return end instanceof Error ? end.message : "no exit";
}
const answer = (value: boolean) =>
  vi.spyOn(consola, "prompt").mockImplementation(async () => value);
const config = () => fs.readFile(path.join(game, "gwen.config.ts"), "utf8");

describe("gwen add of a kit, at a terminal", () => {
  it.each([{ optional: false }, { optional: true }])(
    "asks before it changes a version of the game (optional: $optional)",
    async ({ optional }) => {
      await gameWithKit("2.0.0", { optional });
      await pad("2.0.0");
      const prompt = answer(true);
      vi.mocked(runInstall).mockImplementation(() => pad("1.4.0"));

      expect(await add()).toBe("exit 0");

      expect(prompt).toHaveBeenCalledTimes(1);
      expect(said).toContain("@me/pad is in version 2.0.0, @me/kit asks for ^1.0.0");
      expect(vi.mocked(runInstall).mock.calls).toEqual([[["@me/pad@^1.0.0"], { dev: false }]]);
      expect(await config()).toContain("kit()");
    },
  );

  it("a no changes nothing", async () => {
    await gameWithKit("2.0.0");
    await pad("2.0.0");
    answer(false);

    expect(await add()).toBe("exit 1");

    expect(runInstall).not.toHaveBeenCalled();
    expect(await config()).toBe(CONFIG);
    expect(said).toContain("Installed: @me/kit. The config is unchanged.");
  });

  it("installs with no question a package that the game lists, as it lists it", async () => {
    await gameWithKit("~1.2.0");
    const prompt = answer(false);
    vi.mocked(runInstall).mockImplementation(() => pad("1.2.3"));

    expect(await add()).toBe("exit 0");

    expect(vi.mocked(runInstall).mock.calls).toEqual([[[], { dev: false }]]);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("installs nothing when all is there", async () => {
    await gameWithKit("^1.0.0");
    await pad("1.0.0");

    expect(await add()).toBe("exit 0");

    expect(runInstall).not.toHaveBeenCalled();
    expect(await config()).toContain("kit()");
  });

  it("does not install again a kit that the game lists in its peerDependencies", async () => {
    await gameWithKit("^1.0.0");
    await pad("1.0.0");
    const peerDependencies = { "@me/kit": "1.0.0", "@me/pad": "^1.0.0" };
    await fs.writeFile(path.join(game, "package.json"), JSON.stringify({ peerDependencies }));

    expect(await add()).toBe("exit 0");

    expect(runInstall).not.toHaveBeenCalled();
  });

  it("installs again a kit that the game lists and does not have", async () => {
    await gameWithKit("^1.0.0");
    await pad("1.0.0");
    await fs.rm(path.join(game, "node_modules/@me/kit"), { recursive: true });
    vi.mocked(runInstall).mockImplementationOnce(() => fakeInstall(["@me/kit"]));

    expect(await add()).toBe("exit 0");

    expect(vi.mocked(runInstall).mock.calls).toEqual([[[], { dev: false }]]);
  });

  it.each([
    { lock: "yarn.lock", more: {}, names: ["@me/pad@~1.2.0"], dev: true },
    {
      lock: "yarn.lock",
      more: { devDependencies: { "@me/pad": "~1.2.0" } },
      names: [],
      dev: false,
    },
    { lock: "bun.lock", more: {}, names: [], dev: false },
  ])(
    "$lock: names $names for a package of the peerDependencies ($more)",
    async ({ lock, more, names, dev }) => {
      await gameWithKit(undefined);
      const peerDependencies = { "@me/pad": "~1.2.0" };
      const manifest = { dependencies: { "@me/kit": "1.0.0" }, peerDependencies, ...more };
      await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
      await fs.writeFile(path.join(game, lock), "");
      vi.mocked(runInstall).mockImplementation(() => pad("1.2.3"));

      expect(await add()).toBe("exit 0");

      expect(vi.mocked(runInstall).mock.calls).toEqual([
        [names, dev ? { dev, cwd: game } : { dev }],
      ]);
    },
  );

  it("yarn: names only what is not installed when the run of the peers fails", async () => {
    await gameWithKit(undefined);
    const manifest = { peerDependencies: { "@me/kit": "1.0.0" } };
    await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(game, "yarn.lock"), "");
    await fs.rm(path.join(game, "node_modules/@me/kit"), { recursive: true });
    await releaseRegistry(registry);
    registry = await useRegistry({
      modules: [
        entry("kit", { npm: "@me/kit", requires: { services: ["a:svc"] } }),
        entry("deep", { npm: "@me/deep", provides: ["a:svc"] }),
      ],
    });
    vi.mocked(runInstall).mockImplementation(async (specs, { dev } = {}) => {
      if (dev) throw new Error("no network");
      await fakeInstall(specs);
    });

    expect(await add(true)).toBe("exit 1");

    expect(said).toContain("Installing @me/deep, @me/kit@1.0.0 …");
    expect(said).toContain(
      "Failed to install @me/kit@1.0.0: no network\nInstalled: @me/deep. The config is unchanged.",
    );
  });

  it.each([
    { lock: "yarn.lock", command: 'yarn add -D "@me/pad@~1.2.0"' },
    { lock: "bun.lock", command: 'bun add "@me/pad@~1.2.0"' },
  ])("$lock: shows the command for an optional peer of the game", async ({ lock, command }) => {
    await gameWithKit(undefined, { optional: true });
    const peerDependencies = { "@me/pad": "~1.2.0" };
    const manifest = { dependencies: { "@me/kit": "1.0.0" }, peerDependencies };
    await fs.writeFile(path.join(game, "package.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(game, lock), "");

    expect(await add()).toBe("exit 0");

    expect(said).toContain(`works without @me/pad. To add it: ${command}\n`);
  });

  it("shows a command for the root when only the root lists the optional peer", async () => {
    await gameWithKit(undefined, { optional: true });
    const peerDependencies = { "@me/pad": "~1.2.0" };
    const root = { dependencies: { "@me/kit": "1.0.0" }, peerDependencies };
    const member = path.join(game, "games/one");
    await fs.mkdir(member, { recursive: true });
    await fs.writeFile(path.join(game, "package.json"), JSON.stringify(root));
    await fs.writeFile(path.join(game, "pnpm-workspace.yaml"), 'packages: ["games/*"]\n');
    await fs.writeFile(path.join(game, "pnpm-lock.yaml"), "");
    await fs.writeFile(path.join(member, "package.json"), "{}");
    await fs.writeFile(path.join(member, "gwen.config.ts"), CONFIG);
    vi.spyOn(process, "cwd").mockReturnValue(member);
    vi.stubEnv("npm_config_auto_install_peers", "false");

    expect(await add()).toBe("exit 0");

    const top = await fs.realpath(game);
    expect(said).toContain(`To add it: pnpm --dir "${top}" add -w -D "@me/pad@~1.2.0"\n`);
  });

  it.each([{ fails: false }, { fails: true }])(
    "yarn: the peers of the game in a run apart, then what the game lists and lacks (it fails: $fails)",
    async ({ fails }) => {
      await gameWithKit(undefined);
      const kit = path.join(game, "node_modules/@me/kit/package.json");
      const needs = { "@me/pad": "^1.0.0", "@me/sound": "^1.0.0", "@me/base": "1.0.0" };
      const manifest = JSON.parse(await fs.readFile(kit, "utf8"));
      await fs.writeFile(kit, JSON.stringify({ ...manifest, peerDependencies: needs }));
      const peerDependencies = { "@me/pad": "~1.2.0" };
      const list = (dependencies: object) =>
        fs.writeFile(
          path.join(game, "package.json"),
          JSON.stringify({ dependencies, peerDependencies }),
        );
      const dependencies = { "@me/kit": "1.0.0", "@me/base": "1.0.0" };
      await list(dependencies);
      await fs.writeFile(path.join(game, "yarn.lock"), "");
      vi.mocked(runInstall).mockImplementation(async ([spec]) => {
        if (spec?.startsWith("@me/pad")) return pad("1.2.3");
        if (spec === undefined && fails) throw new Error("no network");
        await fakeInstall([spec ?? "@me/base"]);
        await list({ ...dependencies, "@me/sound": "^1.0.0" });
      });

      expect(await add()).toBe(fails ? "exit 1" : "exit 0");

      expect(said).toContain("Installing @me/sound@^1.0.0, @me/pad@~1.2.0 …");
      expect(said.includes("Failed to install what the game lists: no network")).toBe(fails);
      expect(vi.mocked(runInstall).mock.calls).toEqual([
        [["@me/sound@^1.0.0"], { dev: false }],
        [["@me/pad@~1.2.0"], { dev: true, cwd: game }],
        [[], { dev: false }],
      ]);
    },
  );

  it("stops when the kit keeps its own copy, and names the two", async () => {
    await gameWithKit("1.5.0");
    await pad("1.5.0");
    await pad("1.0.0", "node_modules/@me/kit");

    expect(await add(true)).toBe("exit 1");

    expect(said).toContain("These packages still do not go together");
    expect(said).toMatch(/@me\/pad has two copies, 1\.5\.0 in \S+ and 1\.0\.0 in \S+@me\/kit\S+,/);
    expect(await config()).toBe(CONFIG);
  });

  it("keeps --dev in the install and in the commands to type", async () => {
    await gameWithKit("2.0.0");
    await pad("2.0.0");
    answer(false);

    expect(await add(false, true)).toBe("exit 1");
    expect(said).toContain("gwen add @me/kit --dev --yes");

    await gameWithKit(undefined, { optional: true });
    expect(await add(false, true)).toBe("exit 0");
    expect(said).toContain('npm install -D "@me/pad@^1.0.0"');

    await gameWithKit(undefined);
    vi.mocked(runInstall).mockImplementation((names) => fakeInstall(names));
    expect(await add(false, true)).toBe("exit 0");
    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@me/pad@^1.0.0"], { dev: true }]]);
  });

  it("stops when the install did not give what the kit needs", async () => {
    await gameWithKit(undefined);

    expect(await add()).toBe("exit 1");

    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@me/pad@^1.0.0"], { dev: false }]]);
    expect(said).toContain("Installed: @me/kit. The config is unchanged. These packages still do");
    expect(said).toContain("@me/pad is not installed, @me/kit asks for ^1.0.0");
    expect(await config()).toBe(CONFIG);
  });

  it("stops when the install did not give a package that the game lists", async () => {
    await gameWithKit("~1.2.0");
    vi.mocked(runInstall).mockResolvedValueOnce().mockRejectedValue(new Error("a second install"));

    expect(await add()).toBe("exit 1");

    expect(runInstall).toHaveBeenCalledTimes(1);
    expect(said).toContain("Installed: @me/kit. The config is unchanged. These packages still do");
  });

  it("stops when the module is not on the disk, and names the provider that is", async () => {
    await releaseRegistry(registry);
    registry = await useRegistry({
      modules: [
        entry("kit", { npm: "@me/kit", requires: { services: ["a:svc"] } }),
        entry("deep", { npm: "@me/deep", provides: ["a:svc"] }),
      ],
    });
    vi.mocked(runInstall).mockImplementation(() => fakeInstall(["@me/deep"]));

    expect(await add(true)).toBe("exit 1");

    expect(said).toContain(
      'node_modules has no "@me/kit" for the game after the install. Installed: @me/deep. The config',
    );
  });

  it("stops when the module is not on the disk after its install", async () => {
    expect(await add()).toBe("exit 1");

    expect(vi.mocked(runInstall).mock.calls).toEqual([[["@me/kit"], { dev: false }]]);
    expect(await config()).toBe(CONFIG);
  });

  const asks = (peerDependencies: Record<string, string>) => ({
    version: "1.0.0",
    manifest: { peerDependencies },
  });
  const publish = (published: Published) =>
    vi.mocked(runInstall).mockImplementation((names) => fakeInstall(names, published));
  const installs = () => vi.mocked(runInstall).mock.calls.map(([names]) => names);

  it("installs what a package of the kit needs in turn, and names all of it on a failure", async () => {
    const published = {
      "@me/kit": asks({ "@me/world": "^1.0.0" }),
      "@me/world": asks({ "@me/pad": "^1.0.0" }),
    };
    vi.mocked(runInstall).mockImplementation(async (names) => {
      if (names.includes("@me/pad@^1.0.0")) throw new Error("no network");
      await fakeInstall(names, published);
    });

    expect(await add()).toBe("exit 1");

    expect(installs()).toEqual([["@me/kit"], ["@me/world@^1.0.0"], ["@me/pad@^1.0.0"]]);
    expect(said).toContain("no network");
    expect(said).toContain("Installed: @me/kit, @me/world. The config is unchanged.");
    expect(await config()).toBe(CONFIG);
  });

  it("installs what a package needs when that package is already there", async () => {
    const published = {
      "@me/kit": asks({ "@me/world": "^1.0.0" }),
      "@me/world": asks({ "@me/pad": "^1.0.0" }),
    };
    await fakeInstall(["@me/kit", "@me/world"], published);
    publish(published);

    expect(await add()).toBe("exit 0");

    expect(installs()).toEqual([["@me/pad@^1.0.0"]]);
  });

  it("installs what a provider needs", async () => {
    await releaseRegistry(registry);
    registry = await useRegistry({
      modules: [
        entry("kit", { npm: "@me/kit", requires: { services: ["fixture:svc"] } }),
        entry("deep", { npm: "@me/deep", provides: ["fixture:svc"] }),
      ],
    });
    publish({ "@me/deep": asks({ "@me/pad": "^1.0.0" }) });

    expect(await add(true)).toBe("exit 0");

    expect(installs()).toEqual([["@me/kit", "@me/deep"], ["@me/pad@^1.0.0"]]);
  });

  const needs = (...services: string[]) => entry("kit", { npm: "@me/kit", requires: { services } });
  const gives = (npm: string, service: string) => entry(npm, { npm, provides: [service] });

  it.each([
    {
      what: "names what is installed, and the lines, a provider before the module",
      installed: "@me/kit, @me/deep, @you/kit",
      text: "const list = () => [];\nexport default { modules: list() };\n",
      lines: [
        '  import kit from "@me/kit/module";',
        '  import deep from "@me/deep/module";',
        '  import kitModule from "@you/kit/module";',
        "",
        "  modules: [kitModule(), deep(), kit(), …]",
      ],
    },
    {
      what: "leaves out what it has, and an import of the module",
      installed: "@me/kit",
      text:
        'import deep from "@me/deep/module";\nimport you from "@you/kit/module";\n' +
        'import own from "@me/kit/module";\nexport const later = [own()];\nexport default { modules: [you(), deep()] };\n',
      lines: ["", "  modules: [own(), …]"],
    },
  ])("a config that it cannot write: $what", async ({ text, lines, installed }) => {
    await releaseRegistry(registry);
    registry = await useRegistry({
      modules: [needs("a:svc", "b:svc"), gives("@me/deep", "a:svc"), gives("@you/kit", "b:svc")],
    });
    publish({});
    await fs.writeFile(path.join(game, "gwen.config.ts"), text);

    expect(await add(true)).toBe("exit 1");

    expect(said).toContain(`Installed: ${installed}. The config is unchanged.`);
    expect(said).toContain(`Write these lines in your config:\n\n${lines.join("\n")}\n`);
    expect(await config()).toBe(text);
  });

  it("a module and its provider go in the config in one write", async () => {
    await releaseRegistry(registry);
    registry = await useRegistry({ modules: [needs("a:svc"), gives("@me/deep", "a:svc")] });
    publish({});
    const { rename } = fs;
    vi.spyOn(fs, "rename")
      .mockImplementationOnce(rename)
      .mockRejectedValue(new Error("a second write"));

    expect(await add(true)).toBe("exit 0");

    expect(await config()).toContain("kit(),");
    expect(await config()).toContain("deep(),");
  });

  it.each([
    {
      step: "writes",
      fail: () => fs.mkdir(path.join(game, "gwen.config.ts.tmp")),
      reason: "EISDIR",
    },
    {
      step: "renames",
      fail: () => vi.spyOn(fs, "rename").mockRejectedValue(new Error("no space left")),
      reason: "no space left",
    },
  ])("the disk refuses when it $step the config: shows the lines", async ({ fail, reason }) => {
    publish({});
    await fail();

    expect(await add()).toBe("exit 1");

    expect(said).toContain(reason);
    expect(said).toContain("Installed: @me/kit. The config is unchanged.");
    expect(said).toContain(LINES);
    expect(await config()).toBe(CONFIG);
  });

  it("the disk refuses the config: removes the file that it wrote beside", async () => {
    publish({});
    vi.spyOn(fs, "rename").mockRejectedValue(new Error("no space left"));

    expect(await add()).toBe("exit 1");

    expect(await fs.readdir(game)).not.toContain("gwen.config.ts.tmp");
  });

  it("there is no config: says it, and shows the lines", async () => {
    await fs.rm(path.join(game, "gwen.config.ts"));
    publish({});

    expect(await add()).toBe("exit 1");

    expect(said).toContain("Could not read config file");
    expect(said).toContain(LINES);
  });

  it("stops when two modules ask for versions that do not go together", async () => {
    publish({
      "@me/kit": asks({ "@me/world": "^1.0.0", "@me/pad": "^1.0.0" }),
      "@me/world": asks({ "@me/pad": "^2.0.0" }),
      "@me/pad@^2.0.0": { version: "2.0.0" },
    });

    expect(await add(true)).toBe("exit 1");

    expect(installs().at(-1)).toEqual(["@me/pad@^2.0.0"]);
    expect(said).toContain("@me/pad is in version 2.0.0, @me/kit asks for ^1.0.0");
    expect(await config()).toBe(CONFIG);
  });
});
