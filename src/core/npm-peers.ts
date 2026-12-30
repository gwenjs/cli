/**
 * npm refuses a module when the game has a package out of the range that it needs (`ERESOLVE`),
 * where pnpm, yarn and bun install it. The module is then not on the disk: its ranges come from the
 * registry, and npm compares them.
 */

import { readListedPackages, type PackageIssue } from "@gwenjs/app/resolve";
import { execa } from "execa";
import { readPackageJSON } from "pkg-types";
import { packageDir } from "./brought-module.js";

/** The answer of `npm view`, or one for each version of a range, the newest last. */
interface Manifest {
  readonly peerDependencies?: Record<string, string>;
  readonly peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

/** The packages that the game lists and that make npm refuse `spec`. Empty for another cause. */
export async function npmRefusals(spec: string, projectDir: string, seen = new Set<string>()) {
  // `npm ls` ends with 1 when it finds nothing.
  const npm = async (...args: string[]) =>
    (await execa("npm", [...args, "--json"], { cwd: projectDir, reject: false })).stdout;
  const fields = ["version", "peerDependencies", "peerDependenciesMeta"];
  const answer: Manifest | Manifest[] = JSON.parse((await npm("view", spec, ...fields)) || "{}");
  const { peerDependencies = {}, peerDependenciesMeta = {} } = [answer].flat().at(-1) ?? {};
  const listed = readListedPackages(projectDir);
  // The answer is one version, a list, or an error as an object.
  const versions = async (each: string): Promise<unknown[]> =>
    [JSON.parse((await npm("view", each, "version")) || "[]")]
      .flat()
      .filter((version) => typeof version === "string");
  // For a copy that no registry has. The root of the workspace can have another version of it.
  const fits = async (peer: string, name: string, version: string) => {
    let found = false;
    const tree = await npm("ls", peer, "--depth=0", "--include-workspace-root");
    JSON.parse(tree || "{}", (key, value) => {
      if (key === name && value.version === version) found = true;
      return value;
    });
    return found;
  };
  const issues: PackageIssue[] = [];
  for (const [name, range] of Object.entries(peerDependencies)) {
    const peer = `${name}@${range}`;
    if (seen.has(peer)) continue;
    seen.add(peer);
    const own = listed.get(name);
    if (own === undefined) {
      if (peerDependenciesMeta[name]?.optional) continue;
      issues.push(...(await npmRefusals(peer, projectDir, seen)));
      continue;
    }
    // npm accepts the two ranges when one version is in both.
    const [mine, theirs] = [await versions(`${name}@${own}`), await versions(peer)];
    if (mine.some((version) => theirs.includes(version))) continue;
    const dir = await packageDir(name, projectDir);
    if (dir === undefined && mine.length === 0) continue;
    const version = dir === undefined ? undefined : (await readPackageJSON(dir)).version;
    if (version !== undefined && (await fits(peer, name, version))) continue;
    const installed = version ?? `${own} (not installed)`;
    const problem = { kind: "range", installed } as const;
    issues.push({ package: name, askedBy: spec, range, optional: false, problem });
  }
  return issues;
}
