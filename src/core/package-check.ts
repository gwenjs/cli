/** What is wrong with the packages of the modules of a game, and the command that repairs each one. */

import { GwenPackageError, readListedPackages, type PackageIssue } from "@gwenjs/app/resolve";
import { moduleValueName } from "@gwenjs/kit/module";
import { readPackageJSON } from "pkg-types";
import { readConfiguredModules } from "../utils/config-writer.js";
import { installCommand } from "../utils/package-manager.js";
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
  for (const issue of issues.values()) {
    const problem = describeIssue(issue, await isThere(issue, dir));
    problems.push(`${problem}${replaces(issue, dir)}${await othersAsking(issue, asking, dir)}`);
    if (issue.problem.kind !== "not-installed") specs.set(issue.package, await fixOf(issue, dir));
  }
  // One command for all: npm refuses to install a package while another one is out of range.
  const commands = specs.size > 0 ? [await installCommand([...specs.values()], dir)] : [];
  if ([...issues.values()].some(({ problem }) => problem.kind === "not-installed")) {
    commands.push(await installCommand([], dir));
  }
  for (const name of written) {
    const isListed = [...issues.values()].some((issue) => issue.package === name);
    if (isListed || (await packageDir(name, dir))) continue;
    problems.push(`${name} is not installed`);
    commands.push(`gwen add ${name}`);
  }
  return { problems, commands };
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
