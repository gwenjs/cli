/**
 * package-manager — detect and invoke the project's package manager.
 *
 * Detects which package manager is in use by its lock file, then runs install
 * commands through that package manager via `execa`.
 *
 * @example
 * ```typescript
 * const pm = detectPackageManager()          // 'pnpm'
 * await runInstall(['@gwenjs/physics'])   // pnpm add @gwenjs/physics
 * ```
 */

import fs from "node:fs";
import path from "node:path";
import { gameFolders } from "@gwenjs/app/resolve";
import { execa } from "execa";

/** Supported package managers. */
export type PackageManager = "pnpm" | "npm" | "yarn" | "bun";

/** The lock files, the first one wins. bun has two: `bun.lock` is text, `bun.lockb` is binary. */
const LOCKS = [
  { file: "pnpm-lock.yaml", manager: "pnpm" },
  { file: "yarn.lock", manager: "yarn" },
  { file: "bun.lockb", manager: "bun" },
  { file: "bun.lock", manager: "bun" },
  { file: "package-lock.json", manager: "npm" },
] as const;

interface FoundLock {
  path: string;
  manager: PackageManager;
  /** The file is in a folder above the game. */
  isAbove: boolean;
  /** The path of the game from the root of its workspace, as the workspace lists it. */
  game: string;
}

/**
 * The lock file of a game, else the nearest one above it, up to the root of its workspace or of its
 * git repository.
 */
export function findLock(cwd: string): FoundLock | undefined {
  const folders = gameFolders(cwd);
  const [own = cwd] = folders;
  const game = path
    .relative(folders.at(-1) ?? own, own)
    .split(path.sep)
    .join("/");
  for (const folder of folders) {
    const lock = LOCKS.find(({ file }) => fs.existsSync(path.join(folder, file)));
    if (lock !== undefined) {
      const file = path.join(folder, lock.file);
      return { path: file, manager: lock.manager, isAbove: folder !== own, game };
    }
    if (fs.existsSync(path.join(folder, ".git"))) return undefined;
  }
  return undefined;
}

/**
 * The package manager of a game: the one of its lock file. npm when there is none.
 *
 * @param cwd - Folder of the game. Defaults to `process.cwd()`.
 */
export function detectPackageManager(cwd = process.cwd()): PackageManager {
  return findLock(cwd)?.manager ?? "npm";
}

/**
 * Options for {@link runInstall}.
 */
export interface RunInstallOptions {
  /**
   * Install as a devDependency.
   * @default false
   */
  dev?: boolean;
  /**
   * Working directory in which to run the install command.
   * @default process.cwd()
   */
  cwd?: string;
}

/** pnpm installs the `peerDependencies` of a game, unless the author says no. */
export async function installsPeers(cwd: string): Promise<boolean> {
  // The machine can have no pnpm.
  const read = execa("pnpm", ["config", "get", "auto-install-peers"], { cwd });
  return (await read.catch(() => undefined))?.stdout.trim() !== "false";
}

/** What a plain install needs to give each package that the game lists. */
async function installFlags(pm: PackageManager, cwd: string): Promise<string[]> {
  // In a CI, `pnpm install` refuses a package that its lock file does not have, and so does a yarn
  // after 1. `add` takes it.
  if (pm === "pnpm") return ["--no-frozen-lockfile"];
  // In a game of a workspace, npm leaves out what the root lists.
  if (pm === "npm") return ["--include-workspace-root"];
  if (pm !== "yarn") return [];
  // yarn 1 does not see that a folder of `node_modules` is gone. A later yarn does, and refuses the flag.
  const { stdout } = await execa("yarn", ["--version"], { cwd });
  return stdout.startsWith("1.") ? ["--check-files"] : ["--no-immutable"];
}

/**
 * Runs an install command for the detected package manager.
 *
 * Maps to:
 * - pnpm: `pnpm add [--save-dev] <packages>`
 * - npm:  `npm install [--save-dev] <packages>`
 * - yarn: `yarn add [--dev] <packages>`
 * - bun:  `bun add [--dev] <packages>`
 *
 * With no package: `<manager> install`, with the flag that makes it take all that the game lists.
 *
 * @param packages - List of package names to install.
 * @param options  - Optional install flags and cwd override.
 */
export async function runInstall(
  packages: string[],
  options: RunInstallOptions = {},
): Promise<void> {
  const { dev = false, cwd = process.cwd() } = options;
  const pm = detectPackageManager(cwd);

  const devFlag: Record<PackageManager, string> = {
    pnpm: "--save-dev",
    npm: "--save-dev",
    yarn: "--dev",
    bun: "--dev",
  };

  const addSubCommand: Record<PackageManager, string> = {
    pnpm: "add",
    npm: "install",
    yarn: "add",
    bun: "add",
  };

  const args =
    packages.length === 0
      ? ["install", ...(await installFlags(pm, cwd))]
      : [addSubCommand[pm], ...packages];
  if (dev && packages.length > 0) args.push(devFlag[pm]);

  await execa(pm, args, { cwd, stdio: "inherit" });
}

/** What {@link runInstall} runs, for an author to copy. Quotes: a range can have a space or a `>`. */
export async function installCommand(
  packages: string[],
  { cwd, dev = false }: { cwd: string; dev?: boolean },
): Promise<string> {
  const pm = detectPackageManager(cwd);
  if (packages.length === 0) {
    // The machine can have no yarn, whose version gives the flag.
    const flags = await installFlags(pm, cwd).catch(() => []);
    return [pm, "install", ...flags].join(" ");
  }
  const names = packages.map((name) => `"${name}"`).join(" ");
  return `${pm} ${pm === "npm" ? "install" : "add"} ${dev ? "-D " : ""}${names}`;
}
