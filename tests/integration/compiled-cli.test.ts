/** What the compiled cli asks of Node, and how it reads a kit that a workspace links from its sources. */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";
import { GWEN_BIN } from "../run-gwen.js";

const run = promisify(execFile);
const API = import.meta.resolve("@gwenjs/kit/module");
let work: string;
let game: string;
let registry: string;

beforeEach(async () => {
  registry = await useRegistry({ modules: [entry("other")] });
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-compiled-"));
  game = path.join(work, "game");
  await write("game/package.json", JSON.stringify({ dependencies: { "@me/kit": "1.0.0" } }));
  await write("game/gwen.config.ts", "export default { modules: [] };\n");
  vi.stubEnv("PATH", path.join(work, "no-package-manager"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(work, { recursive: true, force: true });
  await releaseRegistry(registry);
});

async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(path.join(work, file)), { recursive: true });
  await fs.writeFile(path.join(work, file), text);
}

/** Runs the compiled cli in the game. `said` is all that it prints. */
async function gwen(...args: string[]) {
  const child = run(process.execPath, [GWEN_BIN, ...args], {
    cwd: game,
    timeout: 20_000,
  });
  const { stdout, stderr, code } = await child.then(
    (end) => ({ ...end, code: 0 }),
    (error: { stdout: string; stderr: string; code: number }) => error,
  );
  return { stdout, stderr, code, said: stdout + stderr };
}

/** A scene that imports the kit. */
const writeScene = () =>
  write(
    "game/src/scenes/Main.ts",
    `import { defineScene } from "@gwenjs/core/scene";
import { side } from "@me/kit";
console.log(side);
export default defineScene("Main", () => {});
`,
  );

/** The packages of gwen, which a build needs. */
const linkGwen = () =>
  fs.symlink(
    path.join(path.dirname(GWEN_BIN), "../../../node_modules/@gwenjs"),
    path.join(game, "node_modules/@gwenjs"),
  );

/** A kit in `kit/`, linked in the game, which can bring `@me/pad`. `code` comes first in its entry. */
async function linkKit(entryFile: string, code: string, meta: object = {}) {
  const peers = { "@me/pad": "^1.0.0" };
  const manifest = {
    name: "@me/kit",
    version: "1.0.0",
    type: "module",
    exports: { ".": "./side.ts", "./module": `./${entryFile}` },
    peerDependencies: peers,
    peerDependenciesMeta: { "@me/pad": { optional: true } },
  };
  await write("kit/package.json", JSON.stringify(manifest));
  await write("kit/data.json", '{ "a": 1 }\n');
  await write("kit/one.js", 'export default "js";\n');
  await write("kit/two.ts", 'export default "ts" as string;\n');
  await write("kit/three/index.js", 'export default "js";\n');
  await write("kit/four/index.ts", 'export default "ts" as string;\n');
  await write("kit/side.ts", "export const side: string = 'the side';\n");
  await write(
    `kit/${entryFile}`,
    `import { defineGwenModule, optionalModule } from "${API}";
${code}
const load = async () => (await import("@me/pad/module")).default;
export default defineGwenModule({
  meta: ${JSON.stringify({ name: "@me/kit", ...meta })},
  modules: () => ({ pad: optionalModule(load, { package: "@me/pad" }) }),
  setup() {},
});
`,
  );
  await fs.mkdir(path.join(game, "node_modules/@me"), { recursive: true });
  await fs.symlink(path.join(work, "kit"), path.join(game, "node_modules/@me/kit"), "dir");
}

// A hook is for the whole process: `@gwenjs/app` would not know what it reads, and a reload would keep it.
it("gives Node no loader and no hook", async () => {
  const code = `import module, { syncBuiltinESMExports } from "node:module";
module.register = (url) => console.error("a loader: " + url);
module.registerHooks = () => console.error("a hook");
syncBuiltinESMExports();`;
  vi.stubEnv("NODE_OPTIONS", `--import=data:text/javascript,${encodeURIComponent(code)}`);

  const { stdout, stderr } = await gwen("--version");

  expect(stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
  expect(stderr).toBe("");
});

const KITS = [
  {
    what: "a .js import of a .ts",
    file: "module.ts",
    code: 'import { side } from "./side.js"; void side;',
  },
  {
    what: "an import with no extension",
    file: "module.ts",
    code: 'import { side } from "./side"; void side;',
  },
  {
    what: "an import of the folder above",
    file: "src/module.ts",
    code: 'import { side } from "../side.js"; void side;',
  },
  { what: "an enum", file: "module.ts", code: "enum Side { Left } void Side.Left;" },
  {
    what: "imports with no extension in .js",
    file: "module.js",
    code: `import one from "./one";
import two from "./two";
import three from "./three";
import four from "./four";
if ([one, two, three, four].join() !== "js,ts,js,ts") throw new Error("not the files");`,
  },
  {
    what: "a .json, imported and required",
    file: "module.js",
    code: `import { createRequire } from "node:module";
import data from "./data.json";
import typed from "./data.json" with { type: "json" };
const required = createRequire(import.meta.url)("./data.json");
if ([data.a, typed.a, required.a].join() !== "1,1,1") throw new Error("not the data");`,
  },
  {
    what: "a named import of a .ts in .js",
    file: "module.js",
    code: 'import { side } from "./side.ts"; void side;',
  },
  {
    what: "import.meta.resolve of a .json",
    file: "module.js",
    code: `const url = import.meta.resolve("./data.json");
if (!url.startsWith("file:")) throw new Error(url);`,
  },
];

it.each(KITS)(
  "gwen add knows the optional plugins of a linked kit, with $what",
  async ({ file, code }) => {
    await linkKit(file, code);

    const { said } = await gwen("add", "@me/kit", "--without", "pad", "--yes");

    expect(said).not.toContain("is not an optional slot");

    const config = await fs.readFile(path.join(game, "gwen.config.ts"), "utf8");
    expect(config).toMatch(/kit\(\{ modules: \{ pad: false \} \}\)/);
  },
);

it.each(KITS)("a game that imports a linked kit builds, with $what", async ({ file, code }) => {
  await linkKit(file, code);
  await writeScene();
  const config =
    'import kit from "@me/kit/module";\nexport default { modules: [kit({ modules: { pad: false } })] };\n';
  await write("game/gwen.config.ts", config);
  await linkGwen();

  const { said } = await gwen("build");

  expect(said).not.toContain("[error]");
  await expect(fs.readdir(path.join(game, "dist"))).resolves.toContain("index.html");
});

it("a build knows the core variant that a linked kit in .ts needs", async () => {
  await linkKit("module.ts", "", { coreBuild: { id: "physics2d" } });
  await writeScene();
  await linkGwen();

  const { said } = await gwen("build");

  expect(said).toContain(
    'imports @me/kit, which needs the "physics2d" variant; the build is "light"',
  );
});

it.each(["module.ts", "module.js"])(
  "a linked kit in %s brings another one in .ts, and the game builds with no warning",
  async (file) => {
    await linkKit(file, "");
    const exports = { "./module": "./module.ts" };
    const pad = { name: "@me/pad", version: "1.0.0", type: "module", exports };
    await write("pad/package.json", JSON.stringify(pad));
    await write("pad/two.ts", "export enum Two { Is = 2 }\n");
    await write(
      "pad/module.ts",
      `import { defineGwenModule } from "${API}";
import { Two } from "./two.js";
export default defineGwenModule({ meta: { name: "@me/pad" }, setup() { console.log("pad:", Two.Is); } });
`,
    );
    for (const folder of [game, path.join(work, "kit")]) {
      await fs.mkdir(path.join(folder, "node_modules/@me"), { recursive: true });
      await fs.symlink(path.join(work, "pad"), path.join(folder, "node_modules/@me/pad"), "dir");
    }
    const dependencies = { "@me/kit": "1.0.0", "@me/pad": "1.0.0" };
    await write("game/package.json", JSON.stringify({ type: "module", dependencies }));
    await writeScene();
    await write(
      "game/gwen.config.ts",
      'import kit from "@me/kit/module";\nexport default { modules: [kit] };\n',
    );
    await linkGwen();

    const { said } = await gwen("build");

    expect(said).toContain("pad: 2");
    expect(said).not.toMatch(/\[error\]|Warning/);
  },
);

it("a Vite plugin of the game resolves and imports as Node does", async () => {
  await linkKit("module.ts", "");
  await write(
    "game/node_modules/a-plugin/package.json",
    JSON.stringify({ name: "a-plugin", type: "module", exports: "./index.js" }),
  );
  await write("game/node_modules/a-plugin/side.js", "export const side = 1;\n");
  await write(
    "game/node_modules/a-plugin/index.js",
    `import { createRequire } from "node:module";
const config = "../../gwen.config.ts";
const kit = createRequire(import.meta.url)("@me/kit/module").default.meta.name;
const urls = ["./package.json", config].map((file) => import.meta.resolve(file));
const buildStart = async () => {
  const { side } = await import(new URL("./side.js", import.meta.url).href);
  const { named } = await import(config);
  console.log("plugin:", side, named, kit, ...urls);
};
export default { name: "a-plugin", buildStart };
`,
  );
  await write(
    "game/gwen.config.ts",
    `import plugin from "a-plugin";
export const named = "the config";
export default { modules: [], vite: { plugins: [plugin] } };
`,
  );
  await write(
    "game/src/scenes/Main.ts",
    'import { defineScene } from "@gwenjs/core/scene";\nexport default defineScene("Main", () => {});\n',
  );
  await linkGwen();

  const { said } = await gwen("build");

  const line = said.split("\n").find((each) => each.startsWith("plugin:"));
  expect(line?.replaceAll(await fs.realpath(work), "WORK")).toBe(
    "plugin: 1 the config @me/kit file://WORK/game/node_modules/a-plugin/package.json file://WORK/game/gwen.config.ts",
  );
});

/** Two linked kits in the game, `@me/one` in .js and `@me/two` in .ts. `other` is how one reads the other. */
async function linkTwoKits(other: (name: string) => string) {
  await fs.mkdir(path.join(game, "node_modules/@me"), { recursive: true });
  await linkGwen();
  for (const { name, entryFile, from } of [
    { name: "one", entryFile: "module.js", from: "two" },
    { name: "two", entryFile: "module.ts", from: "one" },
  ]) {
    const exports = { "./module": `./${entryFile}` };
    await write(`${name}/package.json`, JSON.stringify({ name, type: "module", exports }));
    await write(
      `${name}/${entryFile}`,
      `import { defineGwenModule } from "${API}";
${other(`@me/${from}/module`)}
void (() => other);
export default defineGwenModule({ meta: { name: "@me/${name}" }, setup() {} });
`,
    );
    const link = path.join(game, "node_modules/@me", name);
    await fs.symlink(path.join(work, name), link, "dir");
    await fs.symlink(path.join(game, "node_modules"), path.join(work, name, "node_modules"));
  }
  await write(
    "game/gwen.config.ts",
    'import one from "@me/one/module";\nimport two from "@me/two/module";\nexport default { modules: [one, two] };\n',
  );
  await write(
    "game/src/scenes/Main.ts",
    'import { defineScene } from "@gwenjs/core/scene";\nexport default defineScene("Main", () => {});\n',
  );
}

it("builds a game with two kits that import each other", async () => {
  await linkTwoKits((name) => `import other from "${name}";`);

  const { code, said } = await gwen("build");

  expect(said).not.toContain("stopped before its end");
  expect(code).toBe(0);
});

it("explains a build that two kits stop, because each one waits for the other", async () => {
  await linkTwoKits((name) => `const other = (await import("${name}")).default;`);

  const { stderr, code } = await gwen("build");

  expect(stderr).toContain("two modules that each `await` the import of the other");
  expect(code).toBe(1);
});
