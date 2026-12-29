/**
 * npm refuses a module when the game has one of its packages out of its range (`ERESOLVE`), where
 * pnpm, yarn and bun install it. The module is then not on the disk: its ranges come from the
 * registry, and npm compares them.
 */

import type { PackageIssue } from "@gwenjs/app/resolve";
import { execa } from "execa";
import { readPackageJSON } from "pkg-types";
import { packageDir } from "./brought-module.js";

/** The packages of the game that make npm refuse `module`. Empty when they are not the cause. */
export async function npmRefusals(module: string, projectDir: string): Promise<PackageIssue[]> {
  // `npm ls` ends with 1 when it finds nothing.
  const npm = (...args: string[]) =>
    execa("npm", [...args, "--json"], { cwd: projectDir, reject: false });
  const { stdout } = await npm("view", module, "peerDependencies");
  const peers: Record<string, unknown> = JSON.parse(stdout || "{}");
  const issues: PackageIssue[] = [];
  for (const [name, range] of Object.entries(peers)) {
    const dir = await packageDir(name, projectDir);
    if (dir === undefined || typeof range !== "string") continue;
    const inRange = await npm("ls", `${name}@${range}`, "--depth=0");
    if (inRange.stdout.includes(`"${name}"`)) continue;
    const { version: installed = "" } = await readPackageJSON(dir);
    const problem = { kind: "range", installed } as const;
    issues.push({ package: name, askedBy: module, range, optional: false, problem });
  }
  return issues;
}
