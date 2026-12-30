/** The installs: packages, what they need in turn, and the versions of the game that have to change. */

import { withKits } from "../core/apart-game.js";
import { isChanged, readCopies, type Copy } from "../core/listed-copies.js";
import type { PeerSpecs } from "../core/peer-packages.js";
import { parseError } from "../core/types/guards.js";
import { logger } from "../utils/logger.js";
import { detectPackageManager, findLock, runInstall } from "../utils/package-manager.js";
import { stop, UNCHANGED } from "./add-request.js";
import { isOnDisk } from "./add-game.js";

/** Names each package that the install changed and that is not in `names`. */
async function warnOfChanges(before: ReadonlyMap<string, Copy>, names: string[]): Promise<void> {
  const after = await readCopies(process.cwd());
  for (const [name, was] of before) {
    const is = after.get(name);
    if (is === undefined || !isChanged(was, is)) continue;
    if (names.some((each) => each === name || each.startsWith(`${name}@`))) continue;
    logger.warn(
      `[GWEN:add] ${detectPackageManager()} changed ${name}, which gwen add did not ask for: ` +
        `it was ${was.version} in ${was.dir}, it is ${is.version} in ${is.dir}.`,
    );
  }
}

interface Packages {
  /** What to add. */
  readonly names: string[];
  /** The same, for packages that only `peerDependencies` list, by folder. */
  readonly peers?: PeerSpecs;
  /**
   * Packages that the game lists, and that it needs too. With a name to install, npm leaves out those
   * of the root of the workspace: a last run takes them.
   */
  readonly listed?: readonly string[];
}

/** Runs the package manager. Gives its error, when it has one. */
export async function tryInstall(
  { names: asked, peers = new Map(), listed = [] }: Packages,
  dev: boolean,
): Promise<string | undefined> {
  const { names, notes } = await withKits({ names: asked, peers, listed }, process.cwd());
  const ofFolders = [...peers].map(([cwd, each]) => ({ cwd, specs: [...each.values()] }));
  const added = [...names, ...ofFolders.flatMap(({ specs }) => specs)];
  let what = added.length === 0 ? "what the game lists" : added.join(", ");
  const lock = findLock(process.cwd());
  const why = lock?.isAbove ? ` with ${lock.manager}, as ${lock.path} says` : "";
  logger.info(`Installing ${what}${why} …`);
  const before = await readCopies(process.cwd());
  try {
    if (names.length > 0 || peers.size === 0) await runInstall(names, { dev });
    // Not in the `dependencies`: a recent yarn refuses a package that is there and a peer too.
    for (const { cwd, specs } of ofFolders) {
      what = specs.join(", ");
      if (cwd !== process.cwd()) logger.info(`${what}: in ${cwd}, whose package.json lists it.`);
      await runInstall(specs, { dev: true, cwd });
    }
    const isThere = await Promise.all(listed.map(isOnDisk));
    if (added.length > 0 && isThere.includes(false)) {
      what = "what the game lists";
      await runInstall([], { dev });
    }
  } catch (error: unknown) {
    return `Failed to install ${what}: ${parseError(error)}`;
  }
  for (const note of notes) logger.info(`${note}.`);
  await warnOfChanges(before, added);
  return undefined;
}

/** @param state - What to say about the game when the package manager fails. */
export async function install(packages: Packages, dev: boolean, state = UNCHANGED): Promise<void> {
  const failure = await tryInstall(packages, dev);
  if (failure !== undefined) stop(`${failure}\n${state}`);
}
