/** Links to the cli `node_modules`, as the installed ones of a game of the tests. */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const INSTALLED = fileURLToPath(new URL("../node_modules", import.meta.url));

/** A real folder `to`, with a link to each entry of `from`. */
export async function linkEntries(
  from: string,
  to: string,
  skip: (name: string) => boolean,
): Promise<void> {
  await fs.mkdir(to, { recursive: true });
  for (const name of await fs.readdir(from)) {
    if (!skip(name)) await fs.symlink(path.join(from, name), path.join(to, name));
  }
}

/**
 * For a game that runs `gwen dev`. With one link to the whole folder, the games would share
 * `node_modules/.vite`: a dev server answers 504 for a file that the other one has just replaced.
 */
export const linkModules = (game: string): Promise<void> =>
  linkEntries(INSTALLED, path.join(game, "node_modules"), (name) => name.startsWith("."));
