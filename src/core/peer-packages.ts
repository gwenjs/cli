/** Where a game lists a package, and if its package manager leaves out the `peerDependencies`. */

import { existsSync } from "node:fs";
import path from "node:path";
import { gameFolders, type PackageIssue } from "@gwenjs/app/resolve";
import { readPackageJSON } from "pkg-types";
import {
  detectPackageManager,
  findLock,
  installsPeers,
  isApart,
} from "../utils/package-manager.js";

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
  /** It is in the `peerDependencies`, and the `peerDependenciesMeta` say that the game can do without. */
  readonly isOptional: boolean;
}

/** `-D` does not change the version there. */
export const isInstalled = (fields: Listing["fields"]) =>
  fields.includes("dependencies") || fields.includes("optionalDependencies");

const isPeerOf = ({ fields }: Listing) => fields.includes("peerDependencies");

/** From the game to the root of its workspace. */
export async function listingsOf(name: string, dir: string): Promise<Listing[]> {
  const files = gameFolders(dir).map((folder) => path.join(folder, "package.json"));
  const listings: Listing[] = [];
  // For a file that is absent, `readPackageJSON` reads one above it.
  for (const file of files.filter(existsSync)) {
    const manifest = await readPackageJSON(file).catch(() => undefined);
    const fields = FIELDS.filter((field) => Object.keys(manifest?.[field] ?? {}).includes(name));
    const isOptional = manifest?.peerDependenciesMeta?.[name]?.optional === true;
    if (fields.length > 0) listings.push({ file, isOwn: file === files[0], fields, isOptional });
  }
  return listings;
}

/** The game lists it in its `peerDependencies` only, and its package manager does not install it. */
export async function isLeftOut({ fields, isOptional }: Listing, dir: string): Promise<boolean> {
  if (fields.some((field) => field !== "peerDependencies")) return false;
  const manager = detectPackageManager(dir);
  return manager === "pnpm" ? !(await installsPeers(dir)) : manager === "yarn" || isOptional;
}

/** What to install with `-D`, by folder, then by name. */
export type PeerSpecs = Map<string, Map<string, string>>;

/**
 * The folder where a package goes in the `devDependencies` too. The game or its workspace lists it in
 * the `peerDependencies`, and no install takes it from another field: yarn does not install these, nor
 * does pnpm with `autoInstallPeers: false`. npm and bun leave out the optional ones only.
 *
 * It is the folder that lists the package: a kit that the root installs does not see one of the game.
 */
export async function peerFolder(
  name: string,
  kind: PackageIssue["problem"]["kind"],
  dir: string,
): Promise<string | undefined> {
  const all = await listingsOf(name, dir);
  // An install in a game apart does not read what the root lists.
  const isAlone = all.some(({ isOwn }) => isOwn) && (await isApart(dir));
  const listings = isAlone ? all.filter(({ isOwn }) => isOwn) : all;
  const fields = listings.flatMap((each) => each.fields);
  if (!listings.some(isPeerOf) || isInstalled(fields)) return undefined;
  const manager = detectPackageManager(dir);
  const isRequired = listings.some((each) => isPeerOf(each) && !each.isOptional);
  if (isRequired && manager !== "yarn" && manager !== "pnpm") return undefined;
  // npm refuses to change one version while another is out of range: one command has to name them all.
  if (manager === "npm" && kind !== "not-installed") return undefined;
  // With no `-D`, yarn 4 refuses to change the version, and pnpm does not write it in the file.
  const own = listings.find(({ isOwn }) => isOwn)?.fields ?? [];
  if (kind !== "not-installed" && own.includes("peerDependencies")) return dir;
  if (fields.includes("devDependencies")) return undefined;
  if (manager === "pnpm" && (await installsPeers(dir))) return undefined;
  const [first] = listings;
  const folder = first === undefined || first.isOwn ? dir : path.dirname(first.file);
  // A game with its own lock file is apart from the workspace.
  return findLock(folder)?.path === findLock(dir)?.path ? folder : dir;
}

/** Puts `spec` in `peers` when the package goes in the `devDependencies`. Else, gives `false`. */
export async function addPeer(
  peers: PeerSpecs,
  { name, kind, spec }: { name: string; kind: PackageIssue["problem"]["kind"]; spec: string },
  dir: string,
): Promise<boolean> {
  const folder = await peerFolder(name, kind, dir);
  if (folder === undefined) return false;
  peers.set(folder, (peers.get(folder) ?? new Map<string, string>()).set(name, spec));
  return true;
}

/** `peers`, less the packages of `issues`, whose range changes: an install takes one for each. */
export function withoutPeers(peers: PeerSpecs, issues: readonly PackageIssue[]): PeerSpecs {
  const names = issues.map((issue) => issue.package);
  const left = [...peers].map(([folder, specs]) => {
    return [folder, new Map([...specs].filter(([name]) => !names.includes(name)))] as const;
  });
  return new Map(left.filter(([, specs]) => specs.size > 0));
}
