/**
 * The games and the packages of the tests of `gwen add` with `peerDependencies`. A file of tests runs
 * `setUp` before each test, and `tearDown` after it. `game` and `npm` are then those of the test.
 */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { vi } from "vitest";
import { serveNpmPackage, type NpmRegistry } from "./npm-registry.js";
import { isAbsent, useCaches } from "./package-managers.js";

const GENERATED = fileURLToPath(new URL("./.generated/add", import.meta.url));
export const run = promisify(execFile);

export const module = (name: string, version: string, peers = {}, brings = "", more = {}) => ({
  name,
  version,
  manifest: {
    type: "module",
    exports: { "./module": "./module.js" },
    peerDependencies: peers,
    ...more,
  },
  files: {
    "module.js": `import { defineGwenModule } from "@gwenjs/kit/module";\n${brings && `import brought from "${brings}/module";\n`}export default defineGwenModule({ meta: { name: "${name}" }, ${brings && "modules: () => ({ pad: brought() }), "}setup() {} });\n`,
  },
});

export const PAD = module("@me/pad", "1.0.0");
export const PAD_2 = module("@me/pad", "2.0.0");
export const WITH_PAD = module("@me/kit", "1.0.0", { "@me/pad": "^1.0.0" }, "@me/pad");
/** The same kit, with a slot for the plugin that the game can leave empty. */
export const WITH_SLOT = module("@me/kit", "1.1.0", { "@me/pad": "^1.0.0" });
WITH_SLOT.files["module.js"] =
  `import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
const pad = async () => (await import("@me/pad/module")).default();
export default defineGwenModule({ meta: { name: "@me/kit" }, setup() {}, modules: () => ({ pad: optionalModule(pad, { package: "@me/pad" }) }) });\n`;
/** It asks for the plugin, and never loads it. */
export const WITH_NONE = module("@me/kit", "1.2.0", { "@me/pad": "^1.0.0" });
export const DUO = module("@me/duo", "1.0.0", { "@me/pad": "^1.0.0", "@me/other": "^1.0.0" });

/** Of a game: it lists `@me/pad` in its `peerDependencies`, and can do without it. */
export const OPTIONAL = { peerDependenciesMeta: { "@me/pad": { optional: true } } };

export let game: string;
let work: string;
export let npm: NpmRegistry;

/** Before each test: a folder for the game, and the registry of the packages above. */
export async function setUp() {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-add-peers-"));
  await fs.mkdir(GENERATED, { recursive: true });
  game = await fs.mkdtemp(path.join(GENERATED, "add-peers-"));
  npm = await serveNpmPackage(
    work,
    module("@me/base", "1.0.0"),
    PAD,
    PAD_2,
    { ...WITH_SLOT, manifest: { ...WITH_SLOT.manifest, ...OPTIONAL } },
    WITH_NONE,
    WITH_PAD,
    module("@me/other", "1.0.0"),
    module("@me/other", "2.0.0"),
    DUO,
    module("@me/loose", "1.0.0", { "@me/pad": "^1.0.0" }, "", OPTIONAL),
  );
  useCaches(work);
  // In a CI, yarn 4 refuses the first install, which writes its lock file.
  vi.stubEnv("YARN_ENABLE_IMMUTABLE_INSTALLS", "false");
}

export async function tearDown() {
  vi.unstubAllEnvs();
  await npm.close();
  await fs.rm(work, { recursive: true, force: true });
  await fs.rm(game, { recursive: true, force: true });
}

export const read = async (file: string) =>
  JSON.parse(await fs.readFile(path.join(game, file), "utf8"));
export const write = (file: string, text: string) => fs.writeFile(path.join(game, file), text);
export const versionOf = async (name: string): Promise<unknown> =>
  (await read(`node_modules/${name}/package.json`)).version;

export const NO_MODULE = "export default { modules: [] };\n";
export const CONFIG = `import kit from "@me/kit/module";\nexport default { modules: [kit()] };\n`;

/** The command that `gwen add` gives for the plugin of `@me/loose`. */
export const TO_ADD = /works without @me\/pad\. To add it: (.+)/;

export const isOut = (manager: string) => isAbsent(manager.split(" ")[0] ?? "");
