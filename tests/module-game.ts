/** A game with its own `gwen.config.ts` and packages of modules that no registry has. */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { linkModules } from "./link-modules.js";

const GENERATED = fileURLToPath(new URL(".generated", import.meta.url));

/** `packages` gives, by package name, the text of the `./module` file. The caller removes the folder. */
export async function writeModuleGame(
  config: string,
  packages: Record<string, string> = {},
): Promise<string> {
  await fs.mkdir(GENERATED, { recursive: true });
  const game = await fs.mkdtemp(path.join(GENERATED, "modules-"));
  await linkModules(game);
  await fs.writeFile(path.join(game, "package.json"), '{ "type": "module" }');
  await fs.writeFile(path.join(game, "gwen.config.ts"), config);
  for (const [name, code] of Object.entries(packages)) {
    const dir = path.join(game, "node_modules", name);
    await fs.mkdir(dir, { recursive: true });
    const manifest = { name, type: "module", exports: { "./module": "./module.js" } };
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify(manifest));
    await fs.writeFile(path.join(dir, "module.js"), code);
  }
  return game;
}
