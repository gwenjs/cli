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
import { readPackageJSON } from "pkg-types";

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
  return (await isYarn1(cwd)) ? ["--check-files"] : ["--no-immutable"];
}

async function isYarn1(cwd: string): Promise<boolean> {
  const { stdout } = await execa("yarn", ["--version"], { cwd });
  return stdout.startsWith("1.");
}

/**
 * Its package manager installs the game alone: it has a lock file, and no root takes its packages. npm,
 * bun and yarn 1 install in the root of a `package.json` whose `workspaces` list the game, also when the
 * game has a lock file. pnpm and a yarn after 1 do not.
 */
export async function isApart(cwd: string): Promise<boolean> {
  const lock = findLock(cwd);
  if (lock === undefined || lock.isAbove) return false;
  if (lock.manager === "pnpm" || !(await isInWorkspaces(cwd, lock.game))) return true;
  // The machine can have no yarn.
  return lock.manager === "yarn" && !(await isYarn1(cwd).catch(() => true));
}

/** The `package.json` of the root lists the game, `game` from there. */
async function isInWorkspaces(cwd: string, game: string): Promise<boolean> {
  const root = path.join(gameFolders(cwd).at(-1) ?? cwd, "package.json");
  // For a file that is absent, `readPackageJSON` reads one above it.
  if (game === "" || !fs.existsSync(root)) return false;
  const { workspaces = [] } = await readPackageJSON(root).catch(() => ({ workspaces: [] }));
  // yarn 1 and bun read `{ packages: [] }` too.
  const patterns = Array.isArray(workspaces) ? workspaces : (workspaces.packages ?? []);
  const lists = (pattern: string) =>
    path.matchesGlob(game, path.posix.normalize(pattern).replace(/\/$/, ""));
  const isOut = patterns.some((each) => each.startsWith("!") && lists(each.slice(1)));
  return !isOut && patterns.some(lists);
}

const readText = (cwd: string, file: string) =>
  fs.promises.readFile(path.join(cwd, file), "utf8").catch(() => "");

/** pnpm and yarn 1 add a package to the root of a workspace only with a flag, which the others refuse. */
async function addFlags(pm: PackageManager, cwd: string): Promise<string[]> {
  if (pm === "pnpm") {
    // Without this list, the file has only the settings of a game that is in no workspace.
    const isRoot = /^["']?packages["']?\s*:/m.test(await readText(cwd, "pnpm-workspace.yaml"));
    return isRoot ? ["-w"] : [];
  }
  if (pm !== "yarn" || !(await readText(cwd, "package.json")).includes('"workspaces"')) return [];
  return (await isYarn1(cwd)) ? ["-W"] : [];
}

/**
 * Runs an install command for the detected package manager.
 *
 * Maps to:
 * - pnpm: `pnpm add [-w] [--save-dev] <packages>`
 * - npm:  `npm install [--save-dev] <packages>`
 * - yarn: `yarn add [-W] [--dev] <packages>`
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
      : [addSubCommand[pm], ...(await addFlags(pm, cwd)), ...packages];
  if (dev && packages.length > 0) args.push(devFlag[pm]);

  await execa(pm, args, { cwd, stdio: "inherit" });
}

/** Before the folder where a package manager works. With a space, bun reads `add` as a script. */
const FOLDER_FLAGS = {
  pnpm: "--dir ",
  npm: "--prefix ",
  yarn: "--cwd ",
  bun: "--cwd=",
} as const;

/**
 * What {@link runInstall} runs, for an author to copy. Quotes: a range can have a space or a `>`.
 *
 * @param options.from - Where the author runs it, for a command that installs in `cwd`.
 */
export async function installCommand(
  packages: string[],
  { cwd, dev = false, from = cwd }: { cwd: string; dev?: boolean; from?: string },
): Promise<string> {
  const pm = detectPackageManager(cwd);
  const place = from === cwd ? [] : [`${FOLDER_FLAGS[pm]}"${cwd}"`];
  const isPlain = packages.length === 0;
  // The machine can have no yarn, whose version gives the flag.
  const flags = await (isPlain ? installFlags(pm, cwd) : addFlags(pm, cwd)).catch(() => []);
  const devFlag = dev && !isPlain ? ["-D"] : [];
  const names = packages.map((name) => `"${name}"`);
  return [
    pm,
    ...place,
    isPlain || pm === "npm" ? "install" : "add",
    ...flags,
    ...devFlag,
    ...names,
  ].join(" ");
}
