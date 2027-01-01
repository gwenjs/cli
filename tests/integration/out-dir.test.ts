/** The folder of a build: no file that a build did not write is ever deleted. */

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { build } from "../../src/index.js";
import { linkModules } from "../link-modules.js";
import { runGwen } from "../run-gwen.js";

/** A folder of this test only. The game is two levels down, so `..` is still in it. */
let work: string;
let game: string;

const FILES = {
  "beside/other-game.txt": "another project",
  "beside/.gwen/index.html": "the page of another game",
  "site/index.html": "the site of the author",
  "games/game/package.json": '{ "type": "module" }\n',
  "games/game/gwen.config.ts": "export default {};\n",
  "games/game/src/player.ts": "export const speed = 3;\n",
  "games/game/public/logo.txt": "logo",
  "games/game/notes/ideas.txt": "ideas",
  "games/game/past/gwen-manifest.json": "{}",
  "games/game/past/old.js": "old",
  "games/game/mac/.DS_Store": "Finder",
  "games/game/dist/old.js": "old",
};

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-out-dir-"));
  game = path.join(work, "games/game");
  for (const [file, text] of Object.entries(FILES)) await write(file, text);
  await fs.mkdir(path.join(game, "empty"));
  await fs.symlink(game, path.join(work, "link-to-game"));
  await fs.symlink(path.join(work, "site"), path.join(game, "link-to-site"));
  await fs.symlink(path.join(game, "src"), path.join(game, "link-to-src"));
  await linkModules(game);
});

afterEach(() => fs.rm(work, { recursive: true, force: true }));

async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(work, file)), { recursive: true });
  await fs.writeFile(path.join(work, file), text);
}

const writeVite = (code: string) =>
  write("games/game/gwen.config.ts", `export default { vite: ${code} };\n`);
const writeConfig = (code: string) => writeVite(`{ build: ${code} }`);

/** The files of the author that are gone or changed, but the ones of `folders`. */
async function lost(...folders: string[]): Promise<string[]> {
  const files = Object.entries(FILES).filter(
    ([file]) =>
      file !== "games/game/gwen.config.ts" && !folders.some((each) => file.startsWith(each)),
  );
  const kept = await Promise.all(
    files.map(async ([file, text]) => {
      const now = await fs.readFile(path.join(work, file), "utf8").catch(() => undefined);
      return now === text ? [] : [file];
    }),
  );
  return kept.flat();
}

const list = (folder: string) => fs.readdir(path.join(game, folder)).catch(() => []);

const REFUSED = [
  { folder: ".", why: "it is the game" },
  { folder: "..", why: "the game is in it" },
  { folder: "../../link-to-game", why: "it is the game" },
  { folder: "past/..", why: "it is the game" },
  { folder: "src", why: "it has the files of src" },
  { folder: "link-to-src", why: "it has the files of src" },
  { folder: "node_modules", why: "it has the files of node_modules" },
  { folder: "public", why: "it has the files of public" },
  { folder: "notes", why: "it has files, and no build wrote them" },
  { folder: "past/old.js", why: "it is a file" },
];

describe("a build refuses", () => {
  it.each(REFUSED)("$folder, asked by the command: $why", async ({ folder, why }) => {
    const modules = await list("node_modules");
    const outDir = path.resolve(game, folder);

    const { errors } = await build({ projectDir: game, outDir });

    expect(errors.join()).toContain(`The build cannot write in ${outDir}: ${why}.`);
    expect(await lost()).toEqual([]);
    expect(await list("node_modules")).toEqual(modules);
    expect(await list("src")).toEqual(["player.ts"]);
  });

  it.each([
    { code: '{ outDir: "." }', why: "it is the game" },
    { code: '{ outDir: "src" }', why: "it has the files of src" },
    { code: '{ rollupOptions: { output: { dir: "GAME/notes" } } }', why: "no build wrote them" },
    { code: '{ outDir: "notes", emptyOutDir: false }', why: "no build wrote them" },
  ])("the folder of the config, $code", async ({ code, why }) => {
    // Rolldown reads `dir` from the folder of the process: a full address stays in this game.
    await writeConfig(code.replace("GAME", game));

    const { errors } = await build({ projectDir: game });

    expect(errors.join()).toContain(why);
    expect(await lost()).toEqual([]);
  });

  it.each(["src", "notes"])("%s, chosen by a late plugin of the game", async (folder) => {
    const plugin = `{ name: "late", configResolved: { order: "post", async handler(config) {
      await null;
      config.build.outDir = config.environments.client.build.outDir = "${folder}";
    } } }`;
    await writeVite(`{ plugins: [${plugin}] }`);

    const { errors } = await build({ projectDir: game });

    expect(errors.join()).toContain("Nothing was deleted");
    expect(await lost("games/game/dist")).toEqual([]);
  });

  it.each([
    { build: '{ rollupOptions: { output: { dir: "GAME/other" } } }' },
    { build: "{}, environments: { client: { build: { outDir: 'other' } } }" },
    { build: "{}, plugins: [{ name: 'x', outputOptions: (o) => ({ ...o, dir: 'GAME/other' }) }]" },
  ])("--out-dir when the config still writes elsewhere, $build", async ({ build: code }) => {
    await writeVite(`{ build: ${code.replace("GAME", game)} }`);

    const { errors } = await build({ projectDir: game, outDir: path.join(game, "web") });

    expect(errors.join()).toContain(
      `--out-dir asks for ${path.join(game, "web")}, and the build writes in`,
    );
    expect(await list("other")).toEqual([]);
  });

  it("the game itself, and names a command that works", async () => {
    const { errors } = await build({ projectDir: game, outDir: game });

    expect(errors.join()).toContain("Run `gwen build --out-dir dist`");
    expect(await lost()).toEqual([]);
  });

  it("does not tell to run a command that fails too", async () => {
    await fs.rm(path.join(game, "dist"), { recursive: true });
    await fs.symlink(path.join(game, "src"), path.join(game, "dist"));

    const { errors } = await build({ projectDir: game });

    expect(errors.join()).toContain("Name a folder that does not exist yet with `--out-dir`.");
    expect(await lost("games/game/dist")).toEqual([]);
  });

  // Vite has emptied `dist` by then, as it does for each build.
  it.each([
    { hook: "outputOptions", code: "(options) => ({ ...options, dir: 'GAME/notes' })" },
    { hook: "buildEnd", code: "function () { this.environment.config.build.outDir = 'notes'; }" },
  ])("a folder that $hook of a plugin names while the build runs", async ({ hook, code }) => {
    await writeVite(`{ plugins: [{ name: "late", ${hook}: ${code.replace("GAME", game)} }] }`);

    const { errors } = await build({ projectDir: game });

    expect(errors.join()).toContain(`${path.join(game, "notes")}: it has files, and no build`);
    expect(await lost("games/game/dist")).toEqual([]);
    expect(await list("notes")).toEqual(["ideas.txt"]);
  });

  it("the folder of an environment, and says where to change it", async () => {
    await writeVite('{ environments: { client: { build: { outDir: "notes" } } } }');

    const { errors } = await build({ projectDir: game });

    expect(errors.join()).toContain("Change it in the `vite` field of gwen.config.ts");
    expect(errors.join()).not.toContain("--out-dir");
    expect(await lost()).toEqual([]);
  });

  it("a folder out of the game that one environment of Vite would empty", async () => {
    const client = '{ build: { outDir: "../../beside", emptyOutDir: true } }';
    const code = `export default { vite: { environments: { client: ${client} } } };\n`;
    await write("games/game/gwen.config.ts", code);

    const { errors } = await build({ projectDir: game });

    expect(errors.join()).toMatch(/The build never empties \S+beside: it is out of the game/);
    expect(await lost()).toEqual([]);
  });

  it("the public folder that the config names", async () => {
    await write("games/game/gwen.config.ts", 'export default { vite: { publicDir: "past" } };\n');

    const { errors } = await build({ projectDir: game, outDir: path.join(game, "past") });

    expect(errors.join()).toContain("it has the files of past");
    expect(await lost()).toEqual([]);
  });
});

describe("a build writes", () => {
  it.each(["dist", "empty", "mac", "new/site", "past"])(
    "in %s, with none of the old files",
    async (to) => {
      const { errors } = await build({ projectDir: game, outDir: path.join(game, to) });

      expect(errors).toEqual([]);
      expect(await list(to)).toEqual(["assets", "gwen-manifest.json", "index.html", "logo.txt"]);
      expect(await lost(`games/game/${to}`)).toEqual([]);
    },
  );

  it.each([
    { from: "the command", folder: "../../beside", code: "{}" },
    { from: "a link", folder: "link-to-site", code: "{}" },
    {
      from: "the command, over emptyOutDir",
      folder: "../../beside",
      code: "{ emptyOutDir: true }",
    },
  ])("out of the game and keeps what is there, from $from", async ({ folder, code }) => {
    await writeConfig(code);
    await write("site/keep.txt", "keep");

    const { errors } = await build({ projectDir: game, outDir: path.resolve(game, folder) });

    expect(errors).toEqual([]);
    expect(await list(folder)).toContain("assets");
    const page = await fs.readFile(path.resolve(game, folder, "index.html"), "utf8");
    expect(page).toContain('<script type="module"');
    expect(await lost("site/index.html")).toEqual([]);
    expect(await list("link-to-site")).toContain("keep.txt");
  });

  it("in the folder of the config, and nowhere else", async () => {
    await writeConfig('{ outDir: "new" }');

    const { errors } = await build({ projectDir: game });

    expect(errors).toEqual([]);
    expect(await list("new")).toContain("index.html");
    // GWEN reads the manifest of the game there, whatever the folder.
    expect(await list("dist")).toEqual(["gwen-manifest.json", "old.js"]);
    expect(await lost()).toEqual([]);
  });

  it("elsewhere than dist, and the game still reads its manifest", async () => {
    await writeConfig('{ outDir: "new" }');
    const read = 'import manifest from "virtual:gwen-manifest";\nconsole.log(manifest);\n';
    const scene = 'import { defineScene } from "@gwenjs/core/scene";\nexport default defineScene';
    await write("games/game/src/scenes/Main.ts", `${read}${scene}("Main", () => {});\n`);

    const { errors } = await build({ projectDir: game });

    expect(errors).toEqual([]);
    const scripts = (await list("new/assets")).filter((name) => name.endsWith(".js"));
    const code = await Promise.all(
      scripts.map((name) => fs.readFile(path.join(game, "new/assets", name), "utf8")),
    );
    expect(code.join()).toContain("gwen_core");
    expect(code.join()).toContain("builtAt");
  });

  it.each([
    { to: "nothing", target: "gone" },
    { to: "src", target: "src" },
  ])("elsewhere than dist when dist is a link to $to", async ({ target }) => {
    await fs.rm(path.join(game, "dist"), { recursive: true });
    await fs.symlink(path.join(game, target), path.join(game, "dist"));

    const { errors } = await build({ projectDir: game, outDir: path.join(game, "web") });

    expect(errors).toEqual([]);
    expect(await list("web")).toContain("index.html");
    expect(await list("src")).toEqual(["player.ts"]);
  });

  it("in the folder of the command, which wins over the config", async () => {
    await writeConfig('{ outDir: "other" }');

    const { errors } = await build({ projectDir: game, outDir: path.join(game, "web") });

    expect(errors).toEqual([]);
    expect(await list("web")).toContain("index.html");
    expect(await list("other")).toEqual([]);
  });

  it("in ../GAME, but not when the disk says that it is the game", async () => {
    const GAME = path.join(work, "games/GAME");
    // On macOS, `GAME` is `game`. Elsewhere, it is another folder, out of the game.
    const isGame = existsSync(GAME);

    const { errors } = await build({ projectDir: game, outDir: GAME });

    expect(errors).toEqual(isGame ? [expect.stringContaining("it is the game")] : []);
    expect(existsSync(path.join(GAME, "index.html"))).toBe(!isGame);
    expect(await list(".")).not.toContain("assets");
    expect(await lost()).toEqual([]);
  });

  it("the page that the game asks for", async () => {
    await write("games/game/game.html", "<!doctype html><title>Mine</title>\n");
    await writeConfig('{ outDir: "other", rollupOptions: { input: "game.html" } }');

    const { errors } = await build({ projectDir: game });

    expect(errors).toEqual([]);
    const page = await fs.readFile(path.join(game, "other/game.html"), "utf8");
    expect(page).toContain("<title>Mine</title>");
  });

  it("over the old files of dist when the config keeps them", async () => {
    await writeConfig("{ emptyOutDir: false }");

    const { errors } = await build({ projectDir: game });

    expect(errors).toEqual([]);
    expect(await list("dist")).toContain("index.html");
    expect(await lost()).toEqual([]);
  });
});

describe("a build that fails", () => {
  // The config is read once in a process: the plugin stops only the first build.
  const STOP = "if (globalThis.isFixed !== GAME) throw new Error('stop')";
  // Two builds of the engine take seconds in the CI, and nothing here looks at it.
  // So the page starts nothing.
  const NO_ENGINE = `transform: (_, id) => id.endsWith("/gwen-entry") ? "export {};" : null`;

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    { hook: "generateBundle", plugin: `generateBundle() { ${STOP} }` },
    { hook: "renderStart", plugin: `renderStart() { ${STOP} }` },
    {
      hook: "outputOptions",
      plugin:
        "outputOptions: (o) => globalThis.isFixed === GAME ? o : { ...o, dir: GAME + '/notes' }",
    },
  ])("in $hook can be run again", async ({ plugin }) => {
    const outDir = path.join(game, "web");
    await writeVite(
      `{ plugins: [{ name: "fail", ${NO_ENGINE}, ${plugin.replaceAll("GAME", JSON.stringify(game))} }] }`,
    );
    expect((await build({ projectDir: game, outDir })).errors).toHaveLength(1);
    expect(await list("web")).not.toContain("index.html");
    vi.stubGlobal("isFixed", game);

    const { errors } = await build({ projectDir: game, outDir });

    expect(errors).toEqual([]);
    expect(await list("web")).toContain("index.html");
    // One script and no `.wasm`: the engine stays out.
    expect(await list("web/assets")).toEqual([expect.stringMatching(/\.js$/)]);
  });

  it.each([
    {
      why: "it stops before it writes",
      vite: `{ plugins: [{ name: "x", transform() { throw new Error("stop") } }] }`,
      error: "stop",
    },
    { why: "`write` is off", vite: "{ build: { write: false } }", error: "wrote no page" },
  ])("does not mark the folder when $why", async ({ vite, error }) => {
    await writeVite(vite);

    const { errors } = await build({ projectDir: game, outDir: path.join(game, "empty") });

    expect(errors.join()).toContain(error);
    expect(await list("empty")).toEqual([]);
  });

  it("is an error when Vite writes no page, even over a past build", async () => {
    await write("games/game/past/index.html", "<p>the past build</p>\n");
    await writeConfig("{ write: false }");

    const { errors } = await build({ projectDir: game, outDir: path.join(game, "past") });

    expect(errors.join()).toContain("Vite ended and wrote no page");
  });
});

describe("gwen build --dry-run", () => {
  // The only test here that starts the command: its options, its code and its message.
  // `gwen-manifest.json` says that a folder comes from a build: the next one empties it.
  it("refuses the same folder, and does not mark it", async () => {
    const { code, error } = await runGwen(game, "build", "--dry-run", "--out-dir", "notes");

    expect(code).toBe(3);
    expect(error).toContain("it has files, and no build wrote them");
    expect(await list("notes")).toEqual(["ideas.txt"]);
    // A build that is not dry prepares the game first.
    expect(await list(".")).not.toContain(".gwen");
  });

  it.each([
    { vite: '{ build: { outDir: "." } }', folder: undefined, why: "it is the game" },
    { vite: '{ publicDir: "past" }', folder: "past", why: "it has the files of past" },
    {
      vite: '{ build: { rollupOptions: { output: { dir: "GAME/notes" } } } }',
      folder: undefined,
      why: "no build",
    },
  ])("reads the config, $vite", async ({ vite, folder, why }) => {
    await writeVite(vite.replace("GAME", game));

    const outDir = folder && path.join(game, folder);
    const { errors } = await build({ projectDir: game, outDir, dryRun: true });

    expect(errors.join()).toContain(why);
    expect(await lost()).toEqual([]);
  });

  it("reads the config as the build does, for production", async () => {
    vi.stubEnv("NODE_ENV", undefined);
    const outDir = 'process.env.NODE_ENV === "production" ? "notes" : "web"';
    await writeVite(
      `{ plugins: [{ name: "x", config: () => ({ build: { outDir: ${outDir} } }) }] }`,
    );

    const { errors } = await build({ projectDir: game, dryRun: true });

    vi.unstubAllEnvs();
    expect(errors.join()).toContain("notes: it has files, and no build wrote them");
  });
});
