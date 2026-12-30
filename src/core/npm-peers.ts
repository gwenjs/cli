/**
 * npm refuses a module when the game has a package out of the range that it needs (`ERESOLVE`),
 * where pnpm, yarn and bun install it. The module is then not on the disk: its ranges come from the
 * registry, and npm compares them.
 */

import type { PackageIssue } from "@gwenjs/app/resolve";
import { execa } from "execa";
import { readPackageJSON } from "pkg-types";
import { packageDir } from "./brought-module.js";

/** The answer of `npm view`, or one for each version of a range, the newest last. */
interface Manifest {
  readonly peerDependencies?: Record<string, string>;
  readonly peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

/** The text names a copy: a path, an address or a tag, but `latest`. */
export const namesCopy = (listed: string) =>
  !/^(npm|catalog):|^latest$/.test(listed) && /[:/]|^(?![vx](\d|\b))[a-z]/i.test(listed);
const isTag = (listed: string) => namesCopy(listed) && !/[:/]/.test(listed);

/** The packages that the game lists and that make npm refuse `spec`. Empty for another cause. */
export async function npmRefusals(spec: string, projectDir: string, seen = new Set<string>()) {
  // `npm ls` ends with 1 when it finds nothing.
  const npm = async (...args: string[]) =>
    (await execa("npm", [...args, "--json"], { cwd: projectDir, reject: false })).stdout;
  const fields = ["version", "peerDependencies", "peerDependenciesMeta"];
  const answer: Manifest | Manifest[] = JSON.parse((await npm("view", spec, ...fields)) || "{}");
  const { peerDependencies = {}, peerDependenciesMeta = {} } = [answer].flat().at(-1) ?? {};
  // Not the packages of the root of the workspace: npm gives the game a copy of its own beside them.
  const game = await readPackageJSON(projectDir);
  const listed = {
    ...game.optionalDependencies,
    ...game.peerDependencies,
    ...game.devDependencies,
    ...game.dependencies,
  };
  // The answer is one version, a list, or an error as an object.
  const versions = async (each: string): Promise<unknown[]> =>
    [JSON.parse((await npm("view", each, "version")) || "[]")]
      .flat()
      .filter((version) => typeof version === "string");
  const issues: PackageIssue[] = [];
  for (const [name, range] of Object.entries(peerDependencies)) {
    const peer = `${name}@${range}`;
    if (seen.has(peer)) continue;
    seen.add(peer);
    const own = listed[name];
    if (own === undefined) {
      if (peerDependenciesMeta[name]?.optional) continue;
      issues.push(...(await npmRefusals(peer, projectDir, seen)));
      continue;
    }
    if (isTag(own)) continue; // npm changes the version of a tag, and does not refuse.
    // One version is in both ranges: npm can take it. Its own error says when it does not.
    const [mine, theirs] = [await versions(`${name}@${own}`), await versions(peer)];
    if (mine.some((version) => theirs.includes(version))) continue;
    const dir = await packageDir(name, projectDir);
    if (dir === undefined && mine.length === 0) continue;
    // For a copy that no registry has.
    if ((await npm("ls", peer, "--depth=0")).includes(`"${name}"`)) continue;
    const version = dir === undefined ? undefined : (await readPackageJSON(dir)).version;
    const installed = version ?? `${own} (not installed)`;
    const chosen = namesCopy(own) ? ({ chosen: true } as const) : {};
    const problem = { kind: "range", installed, ...chosen } as const;
    issues.push({ package: name, askedBy: spec, range, optional: false, problem });
  }
  return issues;
}
