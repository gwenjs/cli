/** The packages that a module asks its game to install, and what is wrong with them. */

import { readPackageIssues, type PackageIssue } from "@gwenjs/app/resolve";
import { readPackageJSON } from "pkg-types";
import { packageDir } from "./brought-module.js";

export interface NeededPackages {
  /** Needed, and not installed. */
  readonly missing: readonly PackageIssue[];
  /** Out of the range of the module, in a copy that the game chose: it stays. */
  readonly chosen: readonly PackageIssue[];
  /** Installed by the game in a version that does not go with the module. */
  readonly clashing: readonly PackageIssue[];
  /** Not installed, and the module works without them. */
  readonly optional: readonly PackageIssue[];
}

export function neededBy(modules: readonly string[], projectDir: string): NeededPackages {
  const issues = readPackageIssues(projectDir, modules);
  const absent = issues.filter(isAbsent);
  return {
    missing: absent.filter(({ optional }) => !optional),
    chosen: issues.filter(isChosen),
    clashing: issues.filter((issue) => !isAbsent(issue) && !isChosen(issue)),
    optional: absent.filter(({ optional }) => optional),
  };
}

/** `modules`, and all that they need in turn: a package that is fine can need one that is not. */
export async function withTheirNeeds(modules: string[], projectDir: string): Promise<string[]> {
  const all = new Set(modules);
  for (const name of all) {
    const dir = await packageDir(name, projectDir);
    const { peerDependencies = {} } = dir === undefined ? {} : await readPackageJSON(dir);
    for (const peer of Object.keys(peerDependencies ?? {})) all.add(peer);
  }
  return [...all];
}

export function isAbsent({ problem }: PackageIssue): boolean {
  return problem.kind === "missing" || problem.kind === "not-installed";
}

/** The game named that copy itself: a path, an address, a tag, an override. It is no error. */
export function isChosen({ problem }: PackageIssue): boolean {
  return problem.kind === "range" && problem.chosen === true;
}

/** What to give to the package manager: what the game lists already, else the range of the module. */
export function toInstall({ package: name, range, problem }: PackageIssue): string {
  const version = problem.kind === "not-installed" ? problem.listed : range;
  return version ? `${name}@${version}` : name;
}

/**
 * The same for a plugin that a kit of the game brings: when the game does not list it and the kit has
 * a copy, as pnpm installs it, the version of that copy.
 */
export async function toInstallBeside(issue: PackageIssue, projectDir: string): Promise<string> {
  if (issue.problem.kind !== "missing") return toInstall(issue);
  const kit = await packageDir(issue.askedBy, projectDir);
  const dir = kit && (await packageDir(issue.package, kit));
  const version = dir && (await readPackageJSON(dir)).version;
  return version ? `${issue.package}@${version}` : toInstall(issue);
}

/**
 * The problem, on one line.
 *
 * @param isThere - The package is installed, and the game does not list it.
 */
export function describeIssue(issue: PackageIssue, isThere = false): string {
  const { package: name, askedBy, range, problem } = issue;
  const asked = range ? `, ${askedBy} asks for ${range}` : "";
  if (problem.kind === "range") return `${name} is in version ${problem.installed}${asked}`;
  if (problem.kind === "copies") {
    const copies = problem.copies.map(({ version, dir }) => `${version} in ${dir}`).join(" and ");
    return `${name} has two copies, ${copies}${asked}`;
  }
  const isUnlisted = problem.kind === "missing" && isThere;
  return `${name} is not ${isUnlisted ? "listed in package.json" : "installed"}${asked}`;
}
