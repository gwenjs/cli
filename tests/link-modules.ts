/**
 * The cli `node_modules` as the installed ones of a game: a real folder of links. With one link to
 * the whole folder, all the games would share `node_modules/.vite`, the cache of `gwen dev`.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const INSTALLED = fileURLToPath(new URL("../node_modules", import.meta.url));

export async function linkModules(game: string): Promise<void> {
  const modules = path.join(game, "node_modules");
  await fs.mkdir(modules);
  const names = (await fs.readdir(INSTALLED)).filter((name) => !name.startsWith("."));
  await Promise.all(
    names.map((name) => fs.symlink(path.join(INSTALLED, name), path.join(modules, name), "dir")),
  );
}
