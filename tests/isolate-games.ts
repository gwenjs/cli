/**
 * Before the tests: makes `tests/.generated` the root of an empty workspace. The search for a lock
 * file goes up from a game. Without this, it finds the one of the cli, and pnpm then changes the
 * `node_modules` and the lock file of the cli.
 */

import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

export async function setup(): Promise<void> {
  const root = new URL(".generated/", import.meta.url);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(fileURLToPath(new URL("pnpm-workspace.yaml", root)), "");
}
