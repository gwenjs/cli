/** What is wrong with the packages of the modules of a game, and the command that repairs each one. */

import {
  GwenApp,
  GwenPackageError,
  readListedPackages,
  type PackageIssue,
} from "@gwenjs/app/resolve";
import { moduleValueName } from "@gwenjs/kit/module";
import { readPackageJSON } from "pkg-types";
import { readConfiguredModules } from "../utils/config-writer.js";
import { detectPackageManager, installCommand, isApart } from "../utils/package-manager.js";
import { withKits } from "./apart-game.js";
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
import { addPeer, isInstalled, listingsOf, type Listing, type PeerSpecs } from "./peer-packages.js";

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
  const peers: PeerSpecs = new Map();
  let isListed = false;
  const isAlone = await isApart(dir);
  for (const issue of issues.values()) {
    const others = await othersAsking(issue, asking, dir);
    const problem = `${describeIssue(issue, await isThere(issue, dir))}${replaces(issue, dir)}${others}`;
    const spec = await fixOf(issue, dir);
    // An install in a game apart does not read what a folder above lists.
    const all = await listingsOf(issue.package, dir);
    const listings = isAlone ? all.filter(({ isOwn }) => isOwn) : all;
    const files = isAbsent(issue) ? [] : toEdit(listings, dir);
    const version = spec.slice(issue.package.length + 1);
    const edit = `. Write version "${version}" of ${issue.package} in ${files.join(" and in ")} first`;
    problems.push(files.length > 0 ? problem + edit : problem);
    const { kind } = issue.problem;
    if (files.length === 0 && (await addPeer(peers, { name: issue.package, kind, spec }, dir))) {
      continue;
    }
    if (files.length === 0 && kind !== "not-installed") specs.set(issue.package, spec);
    // Else `withKits` names it.
    else if (listings.length > 0) isListed = true;
  }
  const repaired = [...issues.values()].map((issue) => issue.package);
  const blind = config === undefined || error !== undefined ? asking : [];
  const install = { names: [...specs.values()], peers, listed: repaired, blind };
  const { names: added, notes } = await withKits(install, dir, asking);
  problems.push(...notes);
  // One command for all: npm refuses to install a package while another one is out of range.
  const commands: string[] = [];
  if (added.length > 0) commands.push(await installCommand(added, { cwd: dir }));
  for (const [cwd, ofFolder] of peers) {
    commands.push(await installCommand([...ofFolder.values()], { cwd, dev: true, from: dir }));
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
