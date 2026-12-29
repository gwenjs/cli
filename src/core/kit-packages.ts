/** The packages that a kit asks its game to install, and what is wrong with them. */

import { readPackageIssues, type PackageIssue } from "@gwenjs/app/resolve";

export interface KitPackages {
  /** Needed, and not installed. */
  readonly missing: readonly PackageIssue[];
  /** Installed by the game in a version that does not go with the kit. */
  readonly clashing: readonly PackageIssue[];
  /** Not installed, and the kit works without them. */
  readonly optional: readonly PackageIssue[];
}

export function kitPackages(kit: string, projectDir: string): KitPackages {
  const issues = readPackageIssues(projectDir, [kit]);
  const absent = issues.filter(isAbsent);
  return {
    missing: absent.filter(({ optional }) => !optional),
    clashing: issues.filter((issue) => !isAbsent(issue)),
    optional: absent.filter(({ optional }) => optional),
  };
}

function isAbsent({ problem }: PackageIssue): boolean {
  return problem.kind === "missing" || problem.kind === "not-installed";
}

/** What to give to the package manager: what the game lists already, else the range of the kit. */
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
