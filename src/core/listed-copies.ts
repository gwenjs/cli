/** The copies of the packages that a game lists: an install can change one that nobody named. */

import path from "node:path";
import { readListedPackages } from "@gwenjs/app/resolve";
import { readPackageJSON } from "pkg-types";
import { packageDir } from "./brought-module.js";

export interface Copy {
  readonly version: string;
  /** The real folder. */
  readonly dir: string;
}

/** By name, the copy of each listed package that is on the disk, with a manifest that can be read. */
export async function readCopies(projectDir: string): Promise<ReadonlyMap<string, Copy>> {
  const copies = new Map<string, Copy>();
  for (const name of readListedPackages(projectDir).keys()) {
    const dir = await packageDir(name, projectDir);
    if (dir === undefined) continue;
    const manifest = await readPackageJSON(dir).catch(() => undefined);
    if (manifest !== undefined) copies.set(name, { version: manifest.version ?? "", dir });
  }
  return copies;
}

/**
 * Another version, or a folder of the author in the place of one of `node_modules`, or the reverse.
 * Between two folders of `node_modules` the version is enough: pnpm gives them other names.
 */
export function isChanged(before: Copy, after: Copy): boolean {
  const isInstalled = ({ dir }: Copy) => dir.split(path.sep).includes("node_modules");
  if (before.version !== after.version) return true;
  return before.dir !== after.dir && !(isInstalled(before) && isInstalled(after));
}
