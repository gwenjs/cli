/** A game that its package manager installs alone, and the kits that only a folder above it installs. */

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { readListedPackages, type PackageIssue } from "@gwenjs/app/resolve";
import { readPackageJSON } from "pkg-types";
import { readConfiguredModules } from "../utils/config-writer.js";
import { detectPackageManager, isApart } from "../utils/package-manager.js";
import { packageDir } from "./brought-module.js";
import { neededBy, withTheirNeeds } from "./needed-packages.js";
import { isLeftOut, listingsOf, type PeerSpecs } from "./peer-packages.js";

interface KitAbove {
  readonly dir: string;
  readonly version: string | undefined;
  readonly asks: readonly string[];
  /** Those that the game has, and that the kit does not see from its folder. */
  readonly unseen: readonly string[];
  /** The folder above lists it by a path or an address, or the author writes it: no registry has it. */
  readonly isElsewhere: boolean;
  /** The game lists it in its `peerDependencies`. */
  readonly isPeer: boolean;
}

/** A package that a registry gives: not a path, an address, nor an alias. */
const isOfRegistry = (spec = "") => /^(catalog:|[^:/]*$)/.test(spec);

/** How the folder that installs the package lists it. */
async function specAbove(name: string, game: string): Promise<string | undefined> {
  let folder = path.dirname(game);
  while (!existsSync(path.join(folder, "node_modules", name))) {
    if (folder === path.dirname(folder)) return undefined;
    folder = path.dirname(folder);
  }
  const manifest = await readPackageJSON(path.join(folder, "package.json")).catch(() => undefined);
  const { dependencies, devDependencies, optionalDependencies, peerDependencies } = manifest ?? {};
  const fields = { ...peerDependencies, ...devDependencies, ...optionalDependencies };
  return { ...fields, ...dependencies }[name];
}

/** The modules of a game apart that it does not install, by name. None for another game. */
async function readKitsAbove(modules: string[], dir: string): Promise<Map<string, KitAbove>> {
  const kits = new Map<string, KitAbove>();
  if (!(await isApart(dir))) return kits;
  const game = await fs.realpath(dir);
  for (const name of await withTheirNeeds(modules, dir)) {
    const copy = await packageDir(name, game);
    if (copy === undefined || !path.relative(game, copy).startsWith("..")) continue;
    const own = (await listingsOf(name, dir)).find(({ isOwn }) => isOwn);
    if (own !== undefined && !(await isLeftOut(own, dir))) continue;
    const { version, peerDependencies } = await readPackageJSON(copy);
    const isLinked = !copy.split(path.sep).includes("node_modules");
    const isElsewhere = isLinked || !isOfRegistry(await specAbove(name, game));
    const asks = Object.keys(peerDependencies ?? {});
    const unseen: string[] = [];
    for (const ask of asks) {
      if ((await packageDir(ask, copy)) || !(await packageDir(ask, game))) continue;
      unseen.push(ask);
    }
    const isPeer = own !== undefined;
    kits.set(name, { dir: copy, version, asks, unseen, isElsewhere, isPeer });
  }
  return kits;
}

const ofConfig = (dir: string) =>
  readConfiguredModules({ configPath: path.join(dir, "gwen.config.ts") });

/** What the kits above ask for `name`. A config that does not load for them does not say it. */
export async function issuesAbove(name: string, dir: string): Promise<PackageIssue[]> {
  const kits = await readKitsAbove(await ofConfig(dir), dir);
  const { missing, clashing } = neededBy([...kits.keys()], dir);
  return [...missing, ...clashing].filter((issue) => issue.package === name);
}

/** The package is installed. It sees the packages of the game that it asks for, and so do its kits. */
export async function isReady(name: string, dir: string): Promise<boolean> {
  const kits = await readKitsAbove([name], dir);
  const isBlind = [...kits.values()].some(({ unseen }) => unseen.length > 0);
  return !isBlind && (await packageDir(name, dir)) !== undefined;
}

interface Install {
  readonly names: readonly string[];
  /** Gets the kits that the game lists there: a recent yarn refuses them in the `dependencies`. */
  readonly peers: PeerSpecs;
  /** Packages that a plain install gives, when the game lists them itself. */
  readonly listed: readonly string[];
  /**
   * Modules that have to see their packages, with the kits that they need. Those to install when absent.
   * A kit can do without a package, or never load it: none for a game that loads.
   */
  readonly blind?: readonly string[];
}

/**
 * Adds what a game apart has to install too:
 * - a package of `listed` that only a folder above lists;
 * - the kits: one of a folder above does not see the package of the game that it asks for, nor does a
 *   kit that asks for this one.
 *
 * `notes` say why, and what the author has to write: show them after the lines of the package manager.
 */
export async function withKits(
  { names, peers, listed, blind }: Install,
  dir: string,
  modules?: string[],
): Promise<{ names: string[]; notes: string[] }> {
  const kits = await readKitsAbove(modules ?? (await ofConfig(dir)), dir);
  const own = names.map((spec) => spec.replace(/(?<!^)@.*$/, ""));
  const given = new Set([...own, ...[...peers.values()].flatMap((each) => [...each.keys()])]);
  const added = [...names];
  const notes: string[] = [];
  const isAlone = await isApart(dir);
  const file = path.join(dir, "package.json");
  // npm makes a link to the folder, and the kit then sees what is beside that folder.
  const tip = " (npm links a folder: give it the file that `npm pack` makes)";
  const isNpm = detectPackageManager(dir) === "npm";
  const how = `. Write it in ${file}, with its path or its address${isNpm ? tip : ""}`;
  for (const name of listed) {
    if (given.has(name)) continue;
    given.add(name);
    if (!isAlone || (await listingsOf(name, dir)).some(({ isOwn }) => isOwn)) continue;
    const spec = readListedPackages(dir).get(name) ?? "";
    if (!isOfRegistry(spec)) {
      notes.push(`${name} is only in a folder above, and the game has its own lock file${how}`);
    } else added.push(/^(catalog:|$)/.test(spec) ? name : `${name}@${spec}`);
  }
  const needed = await withTheirNeeds([...(blind ?? given)], dir);
  for (const name of given) kits.delete(name);
  for (const name of needed) for (const each of kits.get(name)?.unseen ?? []) given.add(each);
  // `given` grows in the loop, which then goes through what is new too.
  for (const seen of given) {
    for (const [name, { dir: copy, version, asks, isElsewhere, isPeer }] of kits) {
      if (!asks.includes(seen)) continue;
      kits.delete(name);
      given.add(name);
      notes.push(
        `${name} is only in ${copy}, and does not see ${seen} in the game, which has its own lock file: the game has to list it too${isElsewhere ? how : ""}`,
      );
      if (isElsewhere) continue;
      const spec = `${name}@${version}`;
      if (isPeer) peers.set(dir, (peers.get(dir) ?? new Map<string, string>()).set(name, spec));
      else added.push(spec);
    }
  }
  return { names: added, notes };
}
