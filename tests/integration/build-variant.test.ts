/**
 * The core variant of `gwen build`, on real games: the real command pipeline, the real modules, the
 * real Vite build. The variant is the one the app picks from its modules.
 */

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LogObject } from "consola";
import { afterEach, describe, expect, it } from "vitest";
import { build } from "../../src/index.js";
import { logger } from "../../src/utils/logger.js";

const TESTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE_MODULES = path.join(TESTS, "../node_modules");
const SCENE =
  'import { defineScene } from "@gwenjs/core/scene";\nexport default defineScene("Main", () => {});\n';
const PHYSICS2D =
  'import physics2d from "@gwenjs/physics2d/module";\nexport default { modules: [physics2d()] };\n';

const games: string[] = [];

afterEach(async () => {
  while (games.length > 0) await fs.rm(games.pop() ?? "", { recursive: true, force: true });
});

/** Writes a game inside the cli tree, with the cli `node_modules` as its installed ones. */
async function writeGame(files: Record<string, string>): Promise<string> {
  await fs.mkdir(path.join(TESTS, ".generated"), { recursive: true });
  const dir = await fs.mkdtemp(path.join(TESTS, ".generated", "variant-"));
  games.push(dir);
  await fs.symlink(NODE_MODULES, path.join(dir, "node_modules"), "dir");
  const all = { "package.json": '{ "type": "module" }', "src/scenes/Main.ts": SCENE, ...files };
  for (const [name, text] of Object.entries(all)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), text);
  }
  return dir;
}

/** Builds the game and gives the result with the "Core variant" lines the user reads. */
async function buildGame(projectDir: string, dryRun = false) {
  const printed: string[] = [];
  const reporters = logger.options.reporters;
  logger.setReporters([
    {
      log: (entry: LogObject) => {
        const line = entry.args.join(" ");
        if (line.startsWith("Core variant")) printed.push(line);
      },
    },
  ]);
  try {
    const result = await build({ projectDir, dryRun });
    return { result, printed };
  } finally {
    logger.setReporters(reporters);
  }
}

const digest = async (file: string) =>
  createHash("sha256")
    .update(await fs.readFile(file))
    .digest("hex");

/** The digest of each `.wasm` file under `dist`. */
async function wasmInDist(dir: string): Promise<string[]> {
  const names = await fs.readdir(path.join(dir, "dist"), { recursive: true });
  const wasm = names.filter((name) => name.endsWith(".wasm"));
  return Promise.all(wasm.map((name) => digest(path.join(dir, "dist", name))));
}

describe("core variant of gwen build", () => {
  it(
    "a physics2d game prints physics2d and its dist holds one WASM file, the physics2d one",
    { timeout: 120_000 },
    async () => {
      const dir = await writeGame({ "gwen.config.ts": PHYSICS2D });

      const { result, printed } = await buildGame(dir);

      expect(result.errors).toEqual([]);
      expect(printed).toEqual(["Core variant: physics2d"]);
      const core = path.join(NODE_MODULES, "@gwenjs/core/wasm/physics2d/gwen_core_bg.wasm");
      expect(await wasmInDist(dir)).toEqual([await digest(core)]);
    },
  );

  it("a build that Vite refuses leaves no WASM file in dist", async () => {
    const dir = await writeGame({
      "gwen.config.ts": PHYSICS2D,
      "src/scenes/Main.ts": "const = ;\n",
    });

    const { result } = await buildGame(dir);

    expect(result.errors.join("\n")).toContain("VITE:TRANSFORM_PARSE_FAILED");
    expect(await wasmInDist(dir)).toEqual([]);
  });

  it("a game that reads virtual:gwen-manifest gets no path to a WASM file", async () => {
    const dir = await writeGame({
      "gwen.config.ts": PHYSICS2D,
      "src/scenes/Main.ts": `import manifest from "virtual:gwen-manifest";\nconsole.log(manifest);\n${SCENE}`,
    });

    const { result } = await buildGame(dir);

    expect(result.errors).toEqual([]);
    const assets = await fs.readdir(path.join(dir, "dist", "assets"));
    const script = assets.find((name) => name.endsWith(".js")) ?? "";
    const code = await fs.readFile(path.join(dir, "dist", "assets", script), "utf8");
    expect(code).toContain("builtAt");
    expect(code).not.toContain("./wasm/");
  });

  it.each<{ from: string; variant: string; files: Record<string, string> }>([
    {
      from: "a physics3d module",
      variant: "physics3d",
      files: {
        "gwen.config.ts":
          'import physics3d from "@gwenjs/physics3d/module";\nexport default { modules: [physics3d()] };\n',
      },
    },
    {
      from: "a module of src/modules",
      variant: "physics2d",
      files: {
        "gwen.config.ts": "export default {};\n",
        "src/modules/solid.ts":
          'import { defineGwenModule } from "@gwenjs/kit/module";\n' +
          'export default defineGwenModule({ meta: { name: "solid", coreBuild: { id: "physics2d" } }, setup() {} });\n',
      },
    },
    {
      from: "engine.variant with no module",
      variant: "physics2d",
      files: { "gwen.config.ts": 'export default { engine: { variant: "physics2d" } };\n' },
    },
    {
      from: "no module and no engine.variant",
      variant: "light",
      files: { "gwen.config.ts": "export default {};\n" },
    },
  ])("prints $variant and writes it in the manifest, from $from", async ({ variant, files }) => {
    const dir = await writeGame(files);

    const { result, printed } = await buildGame(dir, true);

    expect(result.errors).toEqual([]);
    expect(printed).toEqual([`Core variant: ${variant}`]);
    const manifest = await fs.readFile(path.join(dir, "dist", "gwen-manifest.json"), "utf8");
    expect(JSON.parse(manifest).engine.variant).toBe(variant);
  });
});

it("a game built from another folder runs its own Vite plugin", async () => {
  const plugin = `{
  name: "own",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "own.txt", source: "it ran" });
  },
}`;
  const dir = await writeGame({
    "gwen.config.ts": `export default { modules: [], vite: { plugins: [${plugin}] } };\n`,
  });
  expect(process.cwd()).not.toBe(dir);

  const { result } = await buildGame(dir);

  expect(result.errors).toEqual([]);
  expect(await fs.readFile(path.join(dir, "dist/own.txt"), "utf8")).toBe("it ran");
});
