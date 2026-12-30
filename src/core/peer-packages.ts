/** Where a game lists a package, and if its package manager leaves out the `peerDependencies`. */

import { existsSync } from "node:fs";
import path from "node:path";
import { gameFolders, type PackageIssue } from "@gwenjs/app/resolve";
import { readPackageJSON } from "pkg-types";
import { detectPackageManager, installsPeers } from "../utils/package-manager.js";

const FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

/** A `package.json` that lists the package, and where in it. */
export interface Listing {
  readonly file: string;
  /** The one of the game, not one above it. */
  readonly isOwn: boolean;
  readonly fields: readonly (typeof FIELDS)[number][];
}

/** `-D` does not change the version there. */
export const isInstalled = (fields: Listing["fields"]) =>
  fields.includes("dependencies") || fields.includes("optionalDependencies");

/** From the game to the root of its workspace. */
export async function listingsOf(name: string, dir: string): Promise<Listing[]> {
  const files = gameFolders(dir).map((folder) => path.join(folder, "package.json"));
  const listings: Listing[] = [];
  // For a file that is absent, `readPackageJSON` reads one above it.
  for (const file of files.filter(existsSync)) {
    const manifest = await readPackageJSON(file).catch(() => undefined);
    const fields = FIELDS.filter((field) => Object.keys(manifest?.[field] ?? {}).includes(name));
    if (fields.length > 0) listings.push({ file, isOwn: file === files[0], fields });
  }
  return listings;
}

/**
 * The game lists the package in its `peerDependencies`, and no install takes it from another field: it
 * goes in the `devDependencies` too. yarn does not install these, nor does pnpm with
 * `autoInstallPeers: false`.
 */
export async function isPeerOnly(
  name: string,
  kind: PackageIssue["problem"]["kind"],
  dir: string,
): Promise<boolean> {
  const listings = await listingsOf(name, dir);
  const [own] = listings;
  if (!own?.isOwn || !own.fields.includes("peerDependencies")) return false;
  const fields = listings.flatMap((each) => each.fields);
  if (isInstalled(fields)) return false;
  const manager = detectPackageManager(dir);
  if (manager !== "yarn" && manager !== "pnpm") return false;
  // With no `-D`, yarn 4 refuses to change the version, and pnpm does not write it in the file.
  if (kind !== "not-installed") return true;
  if (fields.includes("devDependencies")) return false;
  return manager === "yarn" || !(await installsPeers(dir));
}
