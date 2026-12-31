/** The installs: packages, what they need in turn, and the versions of the game that have to change. */

import { readListedPackages, type PackageIssue } from "@gwenjs/app/resolve";
import { withKits } from "../core/apart-game.js";
import {
  describeIssue,
  isAbsent,
  isChosen,
  neededBy,
  toInstall,
  withTheirNeeds,
} from "../core/needed-packages.js";
import { isChanged, readCopies, type Copy } from "../core/listed-copies.js";
import { npmRefusals } from "../core/npm-peers.js";
import { addPeer, withoutPeers, type PeerSpecs } from "../core/peer-packages.js";
import { parseError } from "../core/types/guards.js";
import { logger } from "../utils/logger.js";
import { detectPackageManager, findLock, runInstall } from "../utils/package-manager.js";
import { ask } from "../utils/prompt.js";
import { again, installedState, stop, UNCHANGED, type AddRequest } from "./add-request.js";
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

/** Runs the package manager. Gives its error, when it has one. `installed` gets what each run installs. */
async function tryInstall(
  { names: asked, peers = new Map(), listed = [] }: Packages,
  { dev, installed }: AddRequest,
): Promise<string | undefined> {
  const { names, notes } = await withKits({ names: asked, peers, listed }, process.cwd());
  const ofFolders = [...peers].map(([cwd, each]) => ({ cwd, specs: [...each.values()] }));
  const added = [...names, ...ofFolders.flatMap(({ specs }) => specs)];
  let what = added.length === 0 ? "what the game lists" : added.join(", ");
  const lock = findLock(process.cwd());
  const why = lock?.isAbove ? ` with ${lock.manager}, as ${lock.path} says` : "";
  logger.info(`Installing ${what}${why} …`);
  const before = await readCopies(process.cwd());
  // A package manager can end well and leave a package out.
  const keep = async (specs: readonly string[]) => {
    for (const name of specs.map((spec) => spec.replace(/(?<!^)@.*$/, ""))) {
      if (await isOnDisk(name)) installed.add(name);
    }
  };
  try {
    if (names.length > 0 || peers.size === 0) await runInstall(names, { dev });
    await keep(names);
    // Not in the `dependencies`: a recent yarn refuses a package that is there and a peer too.
    for (const { cwd, specs } of ofFolders) {
      what = specs.join(", ");
      if (cwd !== process.cwd()) logger.info(`${what}: in ${cwd}, whose package.json lists it.`);
      await runInstall(specs, { dev: true, cwd });
      await keep(specs);
    }
    const isThere = await Promise.all(listed.map(isOnDisk));
    if (added.length > 0 && isThere.includes(false)) {
      what = "what the game lists";
      await runInstall([], { dev });
    }
    await keep(listed);
  } catch (error: unknown) {
    return `Failed to install ${what}: ${parseError(error)}`;
  }
  for (const note of notes) logger.info(`${note}.`);
  await warnOfChanges(before, added);
  return undefined;
}

/** Ends the command. With nothing to name, the package manager can still have left something. */
const fail = (failure: string, request: AddRequest) =>
  stop(`${failure}\n${request.installed.size > 0 ? installedState(request) : UNCHANGED}`);

export async function install(packages: Packages, request: AddRequest): Promise<void> {
  const failure = await tryInstall(packages, request);
  if (failure !== undefined) fail(failure, request);
}

/** Installs the modules. When npm refuses one for a version of the game, that version changes too. */
export async function installModules(modules: string[], request: AddRequest): Promise<void> {
  const own = readListedPackages(process.cwd());
  const names = modules.filter((name) => !own.has(name));
  const listed = modules.filter((name) => own.has(name));
  const peers: PeerSpecs = new Map();
  for (const name of listed) {
    const peer = { name, kind: "not-installed", spec: `${name}@${own.get(name)}` } as const;
    await addPeer(peers, peer, process.cwd());
  }
  const failure = await tryInstall({ names, peers, listed }, request);
  if (failure === undefined) return;
  const asked = detectPackageManager() === "npm" ? modules : [];
  const refusals = asked.map((name) => {
    const version = own.get(name);
    return npmRefusals(version === undefined ? name : `${name}@${version}`, process.cwd());
  });
  const issues = (await Promise.all(refusals).catch(() => [])).flat();
  const chosen = issues.filter(isChosen);
  showChosen(chosen);
  if (chosen.length > 0 || issues.length === 0) fail(failure, request);
  await acceptChanges(issues, request);
  const left = withoutPeers(peers, issues);
  await install({ names: [...names, ...specs(issues)], peers: left, listed }, request);
}

/**
 * Installs what `modules` need beside them, then what these packages need. Ends the command when the
 * game cannot be complete.
 *
 * @returns `modules`, and what was installed for them.
 */
export async function completeModules(modules: string[], request: AddRequest): Promise<string[]> {
  const installed = new Set(modules);
  for (const name of modules) request.installed.add(name);
  const tried = new Set<string>();
  for (;;) {
    const { missing, clashing } = neededBy(
      await withTheirNeeds(modules, process.cwd()),
      process.cwd(),
    );
    const needed = [...missing, ...clashing];
    if (needed.length === 0) return [...installed];
    if (needed.some((issue) => tried.has(toInstall(issue)))) {
      stop(
        `${installedState(request)} These packages still do not go together:\n${describe(needed)}`,
      );
    }
    await installNeeded(needed, request);
    for (const issue of needed) tried.add(toInstall(issue));
    for (const issue of needed) installed.add(issue.package);
  }
}

/** Installs these packages. Asks first when a version of the game has to change. */
export async function installNeeded(
  needed: readonly PackageIssue[],
  request: AddRequest,
): Promise<void> {
  const clashing = needed.filter((issue) => !isAbsent(issue));
  await acceptChanges(clashing, request);
  const added: PackageIssue[] = [];
  const peers: PeerSpecs = new Map();
  const listed: string[] = [];
  for (const issue of needed) {
    const { package: name, problem } = issue;
    const peer = { name, kind: problem.kind, spec: toInstall(issue) };
    if (await addPeer(peers, peer, process.cwd())) continue;
    // An install takes what the game lists. To name it would change how the game lists it.
    if (problem.kind === "not-installed") listed.push(name);
    else added.push(issue);
  }
  await install({ names: specs(added), peers, listed }, request);
}

/** What to install, once for each package: when two modules disagree, the next check says it. */
const specs = (issues: readonly PackageIssue[]) => [
  ...new Map(issues.map((issue) => [issue.package, toInstall(issue)])).values(),
];

const describe = (issues: readonly PackageIssue[]) =>
  issues.map((issue) => `  ${describeIssue(issue)}`).join("\n");

/** Asks before a version of the game changes. Outside a terminal, nothing is chosen for the author. */
export async function acceptChanges(
  clashing: readonly PackageIssue[],
  request: AddRequest,
): Promise<void> {
  if (clashing.length === 0) return;
  logger.warn(`[GWEN:add] A version of the game has to change:\n${describe(clashing)}`);
  if (request.yes) return;
  const state = installedState(request);
  const isAccepted = () => ask("Change it?", { type: "confirm" }, `[GWEN:add] ${state}`);
  if (process.stdin.isTTY && (await isAccepted()) === true) return;
  const kept = request.without?.length ? ` --without ${request.without.join(",")}` : "";
  stop(`${state} To accept, run ${again(request, `--yes${kept}`)}.`);
}

/** Names the copies that the game chose, out of a range. They stay. */
export function showChosen(issues: readonly PackageIssue[]): void {
  for (const issue of issues) {
    logger.info(`${describeIssue(issue)}. The game chose this copy: it stays as it is.`);
  }
}

/** Installs the packages of slots, then what they need. Gives all that is installed. */
export async function installSlots(
  issues: readonly PackageIssue[],
  installed: readonly string[],
  request: AddRequest,
): Promise<string[]> {
  await installNeeded(issues, request);
  return completeModules([...installed, ...issues.map((issue) => issue.package)], request);
}
