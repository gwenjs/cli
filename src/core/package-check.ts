/** What is wrong with the packages of the modules of a game, and the command that repairs each one. */

import { existsSync } from "node:fs";
import path from "node:path";
import {
  gameFolders,
  GwenApp,
  GwenPackageError,
  readListedPackages,
  type PackageIssue,
} from "@gwenjs/app/resolve";
import { moduleValueName } from "@gwenjs/kit/module";
import { readPackageJSON } from "pkg-types";
import { readConfiguredModules } from "../utils/config-writer.js";
import { detectPackageManager, installCommand, installsPeers } from "../utils/package-manager.js";
import type { LoadedProject } from "./app-context.js";
import { packageDir } from "./brought-module.js";
import {
  describeIssue,
  isAbsent,
  neededBy,
  toInstall,
  toInstallBeside,
  withTheirNeeds,
} from "./needed-packages.js";

const keyOf = (issue: PackageIssue) => `${issue.package} ${issue.askedBy}`;
/** The slot of an optional package: the error of gwen says how to turn it off. */
const isSlot = (issue: PackageIssue) => issue.optional && isAbsent(issue);

/** The build refuses the game for packages, and `checkPackages` gives each one. */
export const isTold = ({ error }: LoadedProject) =>
  error instanceof GwenPackageError && !error.packages.some(isSlot);

export interface PackageCheck {
  /** One line for each package that is missing, out of range or in two copies. */
  readonly problems: readonly string[];
  /** What repairs them, in this order. */
  readonly commands: readonly string[];
}

/**
 * Reads what the build refuses, and what a module asks for. Works when the config does not load too,
 * from its text: a missing plugin is a common cause.
 */
export async function checkPackages(
  { app, config, error }: LoadedProject,
  dir: string,
): Promise<PackageCheck> {
  // Not a path, nor an alias as `@/kit`.
  const isPackage = (name: string) => /^(@[\w.-]+\/)?\w[\w.-]*$/.test(name);
  const written = config ? [] : (await readConfiguredModules()).filter(isPackage);
  const loaded = app.modules.map(({ name }) => name);
  const listed = config && loaded.length === 0 ? config.modules.map(moduleValueName) : loaded;
  const names = config ? listed : await withTheirNeeds(written, dir);

  const { missing, clashing } = neededBy(await onlyModules(names, dir), dir);
  const given = error instanceof GwenPackageError ? error.packages : [];
  const refused = given.filter((issue) => !isSlot(issue));
  const issues = new Map(refused.map((issue) => [keyOf(issue), issue]));
  for (const issue of [...missing, ...clashing]) {
    // The build takes a package that is there and not listed, when the module does not bring it.
    if (issue.problem.kind !== "missing" || !(await isThere(issue, dir))) {
      issues.set(keyOf(issue), issue);
    }
  }
  const asking = await withTheirNeeds([...names, ...refused.map((each) => each.askedBy)], dir);
  const problems: string[] = [];
  const specs = new Map<string, string>();
  const devSpecs = new Map<string, string>();
  let isListed = false;
  for (const issue of issues.values()) {
    const others = await othersAsking(issue, asking, dir);
    const problem = `${describeIssue(issue, await isThere(issue, dir))}${replaces(issue, dir)}${others}`;
    const spec = await fixOf(issue, dir);
    const listings = await listingsOf(issue.package, dir);
    const files = isAbsent(issue) ? [] : toEdit(listings, dir);
    const version = spec.slice(issue.package.length + 1);
    const edit = `. Write version "${version}" of ${issue.package} in ${files.join(" and in ")} first`;
    problems.push(files.length > 0 ? problem + edit : problem);
    if (files.length === 0 && (await isPeerOnly(issue, listings, dir)))
      devSpecs.set(issue.package, spec);
    else if (files.length > 0 || issue.problem.kind === "not-installed") isListed = true;
    else specs.set(issue.package, spec);
  }
  // One command for all: npm refuses to install a package while another one is out of range.
  const commands: string[] = [];
  if (specs.size > 0) commands.push(await installCommand([...specs.values()], { cwd: dir }));
  if (devSpecs.size > 0) {
    commands.push(await installCommand([...devSpecs.values()], { cwd: dir, dev: true }));
  }
  if (isListed) commands.push(await installCommand([], { cwd: dir }));
  for (const name of written) {
    const isGiven = [...issues.values()].some((issue) => issue.package === name);
    if (isGiven || (await packageDir(name, dir))) continue;
    problems.push(`${name} is not installed`);
    commands.push(`gwen add ${name}`);
  }
  return { problems, commands };
}

/** The optional slots of the game, and what a module threw while gwen read them. */
export async function readSlots(
  { app, config, error }: LoadedProject,
  dir: string,
): Promise<{ slots: GwenApp["optionalSlots"]; thrown?: unknown }> {
  // gwen stops for a package before it gives the slots.
  if (config === undefined || !(error instanceof GwenPackageError)) {
    return { slots: app.optionalSlots };
  }
  try {
    const { optionalSlots } = await new GwenApp().inspect(config, { root: dir });
    return { slots: optionalSlots };
  } catch (thrown: unknown) {
    // `inspect` keeps each problem, but not what the `validate` of a module throws.
    return { slots: [], thrown };
  }
}

/** One line for each optional slot that is off: who turned it off, and where. */
export async function slotsOff(project: LoadedProject, dir: string): Promise<string[]> {
  const { slots } = await readSlots(project, dir);
  return slots.flatMap((slot) => {
    if (slot.state !== "off") return [];
    const { offBy, askedBy } = slot;
    const who = offBy.from === "game" ? "the game" : offBy.module;
    return [`${who} turned off a slot of ${askedBy} for ${slot.package}, at ${offBy.at}`];
  });
}

/**
 * The game lists the package in its `peerDependencies`, and no install takes it from another field.
 * yarn does not install these, nor does pnpm with `autoInstallPeers: false`.
 */
async function isPeerOnly(
  { problem }: PackageIssue,
  listings: readonly Listing[],
  dir: string,
): Promise<boolean> {
  const [own] = listings;
  if (!own?.isOwn || !own.fields.includes("peerDependencies")) return false;
  const fields = listings.flatMap((each) => each.fields);
  if (isInstalled(fields)) return false;
  const manager = detectPackageManager(dir);
  if (manager !== "yarn" && manager !== "pnpm") return false;
  // With no `-D`, yarn 4 refuses to change the version, and pnpm does not write it in the file.
  if (problem.kind !== "not-installed") return true;
  if (fields.includes("devDependencies")) return false;
  return manager === "yarn" || !(await installsPeers(dir));
}

/** The names that are packages of modules: a module of the game can have the name of a library. */
async function onlyModules(names: readonly string[], dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const name of names) {
    const from = await packageDir(name, dir);
    const { exports } = from === undefined ? {} : await readPackageJSON(from);
    if (exports && typeof exports === "object" && "./module" in exports) found.push(name);
  }
  return found;
}

/** The module that asks for the package can load it, listed by the game or not. */
async function isThere({ package: name, askedBy }: PackageIssue, dir: string): Promise<boolean> {
  return (await packageDir(name, (await packageDir(askedBy, dir)) ?? dir)) !== undefined;
}

/** The version to install. */
async function fixOf(issue: PackageIssue, dir: string): Promise<string> {
  const { package: name, problem } = issue;
  if (problem.kind === "missing") return toInstallBeside(issue, dir);
  // The kit can ask for the version of its own copy only.
  const copy = problem.kind === "copies" ? problem.copies.at(-1) : undefined;
  return copy ? `${name}@${copy.version}` : toInstall(issue);
}

const FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

/** A `package.json` that lists the package, and where in it. */
interface Listing {
  readonly file: string;
  /** The one of the game, not one above it. */
  readonly isOwn: boolean;
  readonly fields: readonly (typeof FIELDS)[number][];
}

/** `-D` does not change the version there. */
const isInstalled = (fields: Listing["fields"]) =>
  fields.includes("dependencies") || fields.includes("optionalDependencies");

/** From the game to the root of its workspace. */
async function listingsOf(name: string, dir: string): Promise<Listing[]> {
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
 * The files where the author writes the version. None when an install in the game can change it: only
 * the game lists the package. A recent yarn refuses it for a peer that is a dependency too.
 */
function toEdit(listings: readonly Listing[], dir: string): string[] {
  const files = listings.map(({ file }) => file);
  if (listings.some(({ isOwn }) => !isOwn)) return files;
  const fields = listings.flatMap((each) => each.fields);
  const isBoth = fields.includes("peerDependencies") && isInstalled(fields);
  return isBoth && detectPackageManager(dir) === "yarn" ? files : [];
}

/** The game can have named one of the two copies itself: a path, an address. */
function replaces({ package: name, problem }: PackageIssue, dir: string): string {
  const own = readListedPackages(dir).get(name) ?? "";
  const isNamed = problem.kind === "copies" && own.includes(":");
  return isNamed ? `. The repair takes the place of "${own}" in package.json` : "";
}

/** The modules that ask for another range: the fix for one can break the other. */
async function othersAsking(
  issue: PackageIssue,
  names: readonly string[],
  dir: string,
): Promise<string> {
  const asks: string[] = [];
  for (const name of names) {
    const from = await packageDir(name, dir);
    const range = from && (await readPackageJSON(from)).peerDependencies?.[issue.package];
    if (range && range !== issue.range) asks.push(`${name} asks for ${range}`);
  }
  if (asks.length === 0) return "";
  return `. ${asks.join(", ")}: if no version goes with both, change the version of one of them`;
}
