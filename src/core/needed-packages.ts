/** The packages that a module asks its game to install, and what is wrong with them. */

import { readPackageIssues, type PackageIssue } from "@gwenjs/app/resolve";
import { readPackageJSON } from "pkg-types";
import { packageDir } from "./brought-module.js";

export interface NeededPackages {
  /** Needed, and not installed. */
  readonly missing: readonly PackageIssue[];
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
    clashing: issues.filter((issue) => !isAbsent(issue)),
    optional: absent.filter(({ optional }) => optional),
  };
}

/** `modules`, and all that they need in turn: a package that is fine can need one that is not. */
export async function withTheirNeeds(modules: string[], projectDir: string): Promise<string[]> {
  const all = new Set(modules);
  for (const name of all) {
    const dir = await packageDir(name, projectDir);
    const { peerDependencies = {} } = dir === undefined ? {} : await readPackageJSON(dir);
    for (const peer of Object.keys(peerDependencies)) all.add(peer);
  }
  return [...all];
}

export function isAbsent({ problem }: PackageIssue): boolean {
  return problem.kind === "missing" || problem.kind === "not-installed";
}

/** What to give to the package manager: what the game lists already, else the range of the module. */
export function toInstall({ package: name, range, problem }: PackageIssue): string {
  const version = problem.kind === "not-installed" ? problem.listed : range;
  return version ? `${name}@${version}` : name;
}

/** The problem, on one line. */
export function describeIssue({ package: name, askedBy, range, problem }: PackageIssue): string {
  const asked = range ? `, ${askedBy} asks for ${range}` : "";
  if (problem.kind === "range") return `${name} is in version ${problem.installed}${asked}`;
  if (problem.kind === "copies") {
    const copies = problem.copies.map(({ version, dir }) => `${version} in ${dir}`).join(" and ");
    return `${name} has two copies, ${copies}${asked}`;
  }
  return `${name} is not installed${asked}`;
}
