/** Before the tests: `gwen add` runs a real package manager, away from the cli. */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The games of the tests of `gwen add`. */
const GAMES = fileURLToPath(new URL(".generated/add", import.meta.url));

export async function setup(): Promise<void> {
  // The search for a lock file goes up from a game. Without the root of a workspace here, it finds
  // the one of the cli, and pnpm then changes the `node_modules` and the lock file of the cli. Not
  // for the other games: Vite serves no file above the root of a workspace.
  await fs.mkdir(GAMES, { recursive: true });
  await fs.writeFile(path.join(GAMES, "pnpm-workspace.yaml"), "");
}
