/** What the game has: its packages, and its config. Reads only. */

import { GwenPackageError, readListedPackages, resolveGwenConfig } from "@gwenjs/app/resolve";
import { readPackageJSON } from "pkg-types";
import { packageDir } from "../core/brought-module.js";
import { parseError } from "../core/types/guards.js";
import { indexInConfig } from "../core/optional-slots.js";
import { readConfiguredModules } from "../utils/config-writer.js";

/** The game lists `name`, or its workspace does. */
export const isListed = (name: string) => readListedPackages(process.cwd()).has(name);
export const isOnDisk = async (name: string) =>
  (await packageDir(name, process.cwd())) !== undefined;

/** The game is in the repository of the package `name`: Node finds it there, and nothing installs it. */
export async function isOwn(name: string): Promise<boolean> {
  // The nearest `package.json`. Node does not look there for a package with no `exports`.
  const manifest = await readPackageJSON(process.cwd()).catch(() => undefined);
  return manifest?.name === name && Boolean(manifest.exports);
}

/**
 * The config has the module. Its text says it only when it does not load. A copy that the game does not
 * list is not loaded: the install can replace it, and Node would keep the old one.
 */
export async function isInConfig(name: string): Promise<boolean> {
  const config = await resolveGwenConfig(process.cwd()).catch(() => undefined);
  if (config === undefined) return (await readConfiguredModules()).includes(name);
  const isThere = (await isOwn(name)) || (isListed(name) && (await isOnDisk(name)));
  if (!isThere) return false;
  return (await indexInConfig(name, process.cwd())) !== undefined;
}

/**
 * Ends with an error when the config, read again after the write, does not have these modules.
 *
 * @param isSound - The config loaded before the write. Else its error is older, and is said already.
 */
export async function checkConfig(names: readonly string[], isSound: boolean): Promise<void> {
  try {
    await resolveGwenConfig(process.cwd(), { fresh: true });
  } catch (error: unknown) {
    if (!isSound) return;
    throw new Error(`The config does not load with it: ${parseError(error)}`, { cause: error });
  }
  const lost: string[] = [];
  for (const name of names) {
    const index = await indexInConfig(name, process.cwd(), { fresh: true });
    if (index === undefined) lost.push(name);
  }
  if (lost.length > 0) throw new Error(`The code of the config removes ${lost.join(", ")}`);
}

/** The packages for which the build refuses the game. */
export const packagesOf = (error: unknown) =>
  error instanceof GwenPackageError ? error.packages : [];

/** A package that the game lists asks for `name`, as a kit does for the plugins that it brings. */
export async function isPeer(name: string): Promise<boolean> {
  for (const listed of readListedPackages(process.cwd()).keys()) {
    const dir = await packageDir(listed, process.cwd());
    const { peerDependencies = {} } = dir === undefined ? {} : await readPackageJSON(dir);
    if (name in peerDependencies) return true;
  }
  return false;
}
