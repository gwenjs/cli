/**
 * `gwen add` command
 *
 * Installs a GWEN module package with the detected package manager and
 * registers it in `gwen.config.ts` automatically.
 *
 * @example
 * ```bash
 * gwen add @gwenjs/physics
 * gwen add @gwenjs/audio --dev
 * gwen add @gwenjs/audio --yes
 * ```
 *
 * When the module declares a hard service that one official registry module provides, the
 * command proposes that module (`--yes` accepts). With several providers it lists them and
 * installs none. An optional service that is not provided prints one info line.
 *
 * Then the packages that the module needs beside it are installed, in its ranges. The command asks
 * for another version of a package of the game only after a yes (or `--yes`). When the package manager
 * changes one by itself, the command says it. The config is written last.
 *
 * The command asks which optional slots of a kit to add. `--yes` takes them all, `--without camera`
 * all but this one: the config then holds `false` for it.
 *
 * When a kit of the game already brings the module, the config does not change: the command shows
 * the call of the kit where the options of the module go.
 */

import fs from "node:fs/promises";
import path from "node:path";
import {
  GwenPackageError,
  loadRawGwenConfig,
  readListedPackages,
  resolveGwenConfig,
  type GwenApp,
  type PackageIssue,
} from "@gwenjs/app/resolve";
import { isGwenModuleCall } from "@gwenjs/kit/module";
import { consola } from "consola";
import { defineCommand } from "citty";
import { readPackageJSON } from "pkg-types";
import { isReady, issuesAbove, withKits } from "../core/apart-game.js";
import { loadProjectModules } from "../core/app-context.js";
import {
  bringersOf,
  packageDir,
  versionInUse,
  type Bringer,
  type Place,
} from "../core/brought-module.js";
import {
  describeIssue,
  isAbsent,
  isChosen,
  neededBy,
  toInstall,
  toInstallBeside,
  withTheirNeeds,
} from "../core/needed-packages.js";
import { isChanged, readCopies, type Copy } from "../core/listed-copies.js";
import { npmRefusals } from "../core/npm-peers.js";
import { addPeer, peerFolder, withoutPeers, type PeerSpecs } from "../core/peer-packages.js";
import { parseError } from "../core/types/guards.js";
import {
  indexInConfig,
  optionsWithout,
  readBroughtSlots,
  type OptionalSlot,
} from "../core/optional-slots.js";
import { entryName } from "../utils/config-entry.js";
import { logger } from "../utils/logger.js";
import {
  detectPackageManager,
  findLock,
  installCommand,
  runInstall,
} from "../utils/package-manager.js";
import {
  appendModuleToConfig,
  ConfigWriteError,
  readConfiguredModules,
} from "../utils/config-writer.js";
import { getModules, type GwenModule } from "../utils/module-registry.js";
import { analyseRequirements } from "../utils/requirements.js";
import { ExitCode } from "../utils/constants.js";
import { again, installedState, stop, UNCHANGED, type AddRequest } from "./add-request.js";
import { addSlots, checkNames, readWithout } from "./add-slots.js";

/**
 * Decide which provider packages to install next to `entry`, and tell the user about the rest.
 *
 * @returns The `npm` names to install in addition to the module (possibly none).
 */
async function resolveProviders(
  entry: GwenModule | undefined,
  registry: GwenModule[],
  assumeYes: boolean,
): Promise<string[]> {
  if (!entry) return [];
  const { unmet, optional } = analyseRequirements(entry, await readConfiguredModules(), registry);

  if (optional.length > 0) {
    const keys = optional.map((u) => `${u.service} (${u.providers.map((p) => p.npm).join(", ")})`);
    logger.info(
      `[GWEN:add] ${entry.npm} works without these optional services: ${keys.join("; ")}. ` +
        `Run "gwen add <package>" to add one.`,
    );
  }

  const accepted: string[] = [];
  for (const { service, providers } of unmet) {
    const [only] = providers;
    if (providers.length !== 1 || only === undefined || only.type !== "official") {
      logger.warn(
        `[GWEN:add] ${entry.npm} requires service "${service}". Candidates: ` +
          `${providers.map((p) => p.npm).join(", ")}. Run "gwen add <package>" to pick one; ` +
          `nothing was installed for it.`,
      );
      continue;
    }
    if (accepted.includes(only.npm)) continue;
    if (assumeYes || (await confirmProvider(entry.npm, service, only.npm))) {
      accepted.push(only.npm);
    }
  }
  return accepted;
}

/** Ask the user; outside a terminal, say how to accept and answer no. */
async function confirmProvider(consumer: string, service: string, provider: string) {
  const question = `${consumer} requires service "${service}", provided by ${provider}. Install it?`;
  if (!process.stdin.isTTY) {
    logger.warn(`[GWEN:add] ${question} Not asked outside a terminal: re-run with --yes.`);
    return false;
  }
  return (await consola.prompt(question, { type: "confirm" })) === true;
}

/** The game lists `name`, or its workspace does. */
const isListed = (name: string) => readListedPackages(process.cwd()).has(name);
const isOnDisk = async (name: string) => (await packageDir(name, process.cwd())) !== undefined;

/**
 * The config has the module. Its text says it only when it does not load. A copy that the game does not
 * list is not loaded: the install can replace it, and Node would keep the old one.
 */
async function isInConfig(name: string): Promise<boolean> {
  const config = await resolveGwenConfig(process.cwd()).catch(() => undefined);
  if (config === undefined) return (await readConfiguredModules()).includes(name);
  if (!isListed(name) || !(await isOnDisk(name))) return false;
  return (await indexInConfig(name, process.cwd())) !== undefined;
}

/**
 * Ends with an error when the config, read again after the write, does not have these modules.
 *
 * @param isSound - The config loaded before the write. Else its error is older, and is said already.
 */
async function checkConfig(names: readonly string[], isSound: boolean): Promise<void> {
  try {
    await resolveGwenConfig(process.cwd(), { fresh: true });
  } catch (error: unknown) {
    if (!isSound) return;
    throw new Error(`The config does not load with it: ${parseError(error)}`, { cause: error });
  }
  const lost: string[] = [];
  for (const name of names) {
    const index = await indexInConfig(name, process.cwd(), { fresh: true });
    if (index === undefined) lost.push(name);
  }
  if (lost.length > 0) throw new Error(`The code of the config removes ${lost.join(", ")}`);
}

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
async function tryInstall(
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
async function install(packages: Packages, dev: boolean, state = UNCHANGED): Promise<void> {
  const failure = await tryInstall(packages, dev);
  if (failure !== undefined) stop(`${failure}\n${state}`);
}

/** Installs the modules. When npm refuses one for a version of the game, that version changes too. */
async function installModules(modules: string[], request: AddRequest): Promise<void> {
  const own = readListedPackages(process.cwd());
  const names = modules.filter((name) => !own.has(name));
  const listed = modules.filter((name) => own.has(name));
  const peers: PeerSpecs = new Map();
  for (const name of listed) {
    const peer = { name, kind: "not-installed", spec: `${name}@${own.get(name)}` } as const;
    await addPeer(peers, peer, process.cwd());
  }
  const failure = await tryInstall({ names, peers, listed }, request.dev);
  if (failure === undefined) return;
  const asked = detectPackageManager() === "npm" ? modules : [];
  const refusals = asked.map((name) => {
    const version = own.get(name);
    return npmRefusals(version === undefined ? name : `${name}@${version}`, process.cwd());
  });
  const issues = (await Promise.all(refusals).catch(() => [])).flat();
  const chosen = issues.filter(isChosen);
  showChosen(chosen);
  if (chosen.length > 0 || issues.length === 0) stop(`${failure}\n${UNCHANGED}`);
  await acceptChanges(issues, request, `Nothing is installed. ${UNCHANGED}`);
  const left = withoutPeers(peers, issues);
  await install({ names: [...names, ...specs(issues)], peers: left, listed }, request.dev);
}

/**
 * Installs what `modules` need beside them, then what these packages need. Ends the command when the
 * game cannot be complete.
 *
 * @returns `modules`, and what was installed for them.
 */
async function completeModules(modules: string[], request: AddRequest): Promise<string[]> {
  const installed = new Set(modules);
  const tried = new Set<string>();
  for (;;) {
    const state = installedState([...installed]);
    const { missing, clashing } = neededBy(
      await withTheirNeeds(modules, process.cwd()),
      process.cwd(),
    );
    const needed = [...missing, ...clashing];
    if (needed.length === 0) return [...installed];
    if (needed.some((issue) => tried.has(toInstall(issue)))) {
      stop(`${state} These packages still do not go together:\n${describe(needed)}`);
    }
    await installNeeded(needed, request, state);
    for (const issue of needed) tried.add(toInstall(issue));
    for (const issue of needed) installed.add(issue.package);
  }
}

/** Installs these packages. Asks first when a version of the game has to change. */
async function installNeeded(
  needed: readonly PackageIssue[],
  request: AddRequest,
  state: string,
): Promise<void> {
  const clashing = needed.filter((issue) => !isAbsent(issue));
  await acceptChanges(clashing, request, state);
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
  await install({ names: specs(added), peers, listed }, request.dev, state);
}

/** What to install, once for each package: when two modules disagree, the next check says it. */
const specs = (issues: readonly PackageIssue[]) => [
  ...new Map(issues.map((issue) => [issue.package, toInstall(issue)])).values(),
];

const describe = (issues: readonly PackageIssue[]) =>
  issues.map((issue) => `  ${describeIssue(issue)}`).join("\n");

/** Asks before a version of the game changes. Outside a terminal, nothing is chosen for the author. */
async function acceptChanges(
  clashing: readonly PackageIssue[],
  request: AddRequest,
  state: string,
): Promise<void> {
  if (clashing.length === 0) return;
  logger.warn(`[GWEN:add] A version of the game has to change:\n${describe(clashing)}`);
  if (request.yes) return;
  const ask = () => consola.prompt("Change it?", { type: "confirm" });
  if (process.stdin.isTTY && (await ask()) === true) return;
  const kept = request.without?.length ? ` --without ${request.without.join(",")}` : "";
  stop(`${state} To accept, run ${again(request, `--yes${kept}`)}.`);
}

/** Names the copies that the game chose, out of a range. They stay. */
function showChosen(issues: readonly PackageIssue[]): void {
  for (const issue of issues) {
    logger.info(`${describeIssue(issue)}. The game chose this copy: it stays as it is.`);
  }
}

/** Installs the packages of slots, then what they need. Gives all that is installed. */
async function installSlots(
  issues: readonly PackageIssue[],
  installed: readonly string[],
  request: AddRequest,
): Promise<string[]> {
  await installNeeded(issues, request, installedState(installed));
  return completeModules([...installed, ...issues.map((issue) => issue.package)], request);
}

/** Names the packages that `module` works without, with the command that adds each one. */
async function showOptional(
  { module, dev }: AddRequest,
  slots: readonly OptionalSlot[],
): Promise<void> {
  for (const issue of neededBy([module], process.cwd()).optional) {
    if (slots.some((slot) => slot.package === issue.package)) continue;
    const from = process.cwd();
    const folder = await peerFolder(issue.package, issue.problem.kind, from);
    const place = { cwd: folder ?? from, from, dev: dev || folder !== undefined };
    const command = await installCommand([toInstall(issue)], place);
    logger.info(`${module} works without ${issue.package}. To add it: ${command}`);
  }
}

/** The packages for which the build refuses the game. */
const packagesOf = (error: unknown) => (error instanceof GwenPackageError ? error.packages : []);

/** A package that the game lists asks for `name`, as a kit does for the plugins that it brings. */
async function isPeer(name: string): Promise<boolean> {
  for (const listed of readListedPackages(process.cwd()).keys()) {
    const dir = await packageDir(listed, process.cwd());
    const { peerDependencies = {} } = dir === undefined ? {} : await readPackageJSON(dir);
    if (name in peerDependencies) return true;
  }
  return false;
}

/**
 * The modules of the game. A build that refuses the game for `module`, or for what it needs, does not
 * give them: these packages are installed first, then the game says if a kit brings `module`.
 */
async function loadModules(request: AddRequest) {
  const { module } = request;
  let game = await loadProjectModules(process.cwd());
  let state = UNCHANGED;
  const issues = [...packagesOf(game.error), ...(await issuesAbove(module, process.cwd()))];
  const issue = issues.find((each) => each.package === module);
  if (issue && (await peerFolder(module, issue.problem.kind, process.cwd()))) {
    await installNeeded([issue], request, UNCHANGED);
  } else if (issue !== undefined) {
    if (!isAbsent(issue)) await acceptChanges([issue], request, UNCHANGED);
    const isMissing = issue.problem.kind !== "not-installed";
    await installModules(
      [isMissing ? await toInstallBeside(issue, process.cwd()) : module],
      request,
    );
  }
  if (issue !== undefined || issues.some(({ askedBy }) => askedBy === module)) {
    const installed = await completeModules([module], request);
    state = installedState(installed);
    game = await loadProjectModules(process.cwd());
  }
  // The game does not say who brings `module`: the config must not get what a kit brings.
  const isRefused =
    packagesOf(game.error).length > 0 && (await isPeer(module)) && !(await isInConfig(module));
  const isLost = issue !== undefined && game.error !== undefined && game.modules.length === 0;
  if (isRefused || isLost) stop(`${state}\n${parseError(game.error)}`);
  return game;
}

/** Says who brings `plugin`, and where its options go. */
async function showBringers(plugin: string, bringers: readonly Bringer[]): Promise<void> {
  const names = [...new Set(bringers.map(({ by }) => by))].join(", ");
  logger.success(`${plugin} is already in the game, brought by ${names}. The config is unchanged.`);
  await showPlaces(bringers.flatMap(({ place }) => place ?? []));
}

/** Shows the options to write in the config, in the call of the kit that takes them. */
async function showPlaces(places: readonly Place[]): Promise<void> {
  if (places.length === 0) return;
  const { config, configFile } = await loadRawGwenConfig(process.cwd());
  const text = await fs.readFile(path.resolve(configFile), "utf8");
  const lines = await Promise.all(
    places.map(async ({ kit, index, options }) => {
      const name = await entryName(text, index, isGwenModuleCall(config.modules?.[index]));
      return name === undefined ? `  ${options}  // for ${kit}` : `  ${name}(${options})`;
    }),
  );
  logger.info(
    `To set its options, write them in ${path.basename(configFile)}` +
      `${lines.length === 1 ? "" : ", in one of these places"}. ` +
      `Keep the options that are already there.\n\n${lines.join("\n")}\n`,
  );
}

/** Stops for slots that only the author can turn off, in a call of the config. Shows what to write. */
async function stopToLeaveOut(
  why: string,
  slots: readonly OptionalSlot[],
  places: readonly Place[],
  state: string,
): Promise<never> {
  await showPlaces(places);
  const names = slots.map((slot) => slot.name).join(", ");
  return stop(`${why}. Leave out ${names} there, and run it again. ${state}`);
}

/** `--without` for a module that a kit brings: its slots are in the call of the kit of the config. */
async function leaveOutInKit(request: AddRequest, modules: GwenApp["modules"]): Promise<void> {
  const { module, without = [] } = request;
  const slots = await readBroughtSlots(module, process.cwd());
  checkNames(slots, new Set(slots.map(({ name }) => name)), request, UNCHANGED);
  const on = slots.filter(({ name, state }) => without.includes(name) && state !== "off");
  if (on.length === 0) return;
  const bringers = bringersOf(module, modules, optionsWithout(on));
  const places = bringers.flatMap(({ place }) => place ?? []);
  const kits = places.length > 0 ? places.map(({ kit }) => kit) : bringers.map(({ by }) => by);
  const why = `${[...new Set(kits)].join(", ")} brings ${module}`;
  await stopToLeaveOut(why, on, places, UNCHANGED);
}

/** Named export consumed by bin.ts and tests. */
export const addCommand = defineCommand({
  meta: {
    name: "add",
    description: "Install a module and register it in gwen.config.ts",
  },
  args: {
    module: {
      type: "positional",
      description: "Module package name",
      required: true,
    },
    dev: {
      type: "boolean",
      description: "Install as devDependency",
      default: false,
    },
    yes: {
      type: "boolean",
      description:
        "Ask nothing: install the single official provider of an unmet service and the optional packages of a kit, and change the versions of the game that a kit refuses",
      default: false,
    },
    without: {
      type: "string",
      description: "Optional slots of a kit to leave out, separated by commas; takes the others",
    },
  },
  async run({ args, rawArgs }) {
    const moduleName = args.module as string;
    const isDev = args.dev as boolean;
    const assumeYes = args.yes as boolean;
    const without = readWithout(args.without, rawArgs);
    if (moduleName.includes("@", 1)) stop(`"${moduleName}": give the name alone, with no version.`);

    // Validate against the module registry (non-fatal — unofficial packages are allowed).
    const registryModules = await getModules();
    const isKnown = registryModules.some((m) => m.npm === moduleName);
    if (!isKnown) {
      logger.warn(
        `[GWEN:add] "${moduleName}" is not in the GWEN module registry. Proceeding anyway.`,
      );
    }

    const request: AddRequest = { module: moduleName, dev: isDev, yes: assumeYes, without };
    const { modules, error } = await loadModules(request);
    const bringers = bringersOf(moduleName, modules);
    if (bringers.length > 0) {
      if (without) await leaveOutInKit(request, modules);
      if (!isListed(moduleName)) {
        const version = await versionInUse(moduleName, modules, process.cwd());
        if (version !== undefined) await install({ names: [`${moduleName}@${version}`] }, isDev);
        else {
          logger.warn(
            `[GWEN:add] ${moduleName} is not installed: the version that its kit runs is not found. ` +
              `To import it in the game, install that same version.`,
          );
        }
      }
      await showBringers(moduleName, bringers);
      process.exit(ExitCode.SUCCESS);
    }
    if (modules.length === 0 && error !== undefined && !(await isInConfig(moduleName))) {
      logger.warn(
        `[GWEN:add] The config has an error, so a kit that brings ${moduleName} is not seen: ` +
          parseError(error),
      );
    }

    const providers = await resolveProviders(
      registryModules.find((m) => m.npm === moduleName),
      registryModules,
      assumeYes,
    );

    const isInstalled = isListed(moduleName) && (await isReady(moduleName, process.cwd()));
    const names = isInstalled ? providers : [moduleName, ...providers];
    if (names.length > 0) await installModules(names, request);
    for (const name of names) {
      if (await isReady(name, process.cwd())) continue;
      stop(`node_modules has no "${name}" for the game after the install. ${UNCHANGED}`);
    }
    const complete = await completeModules([moduleName, ...providers], request);
    const { left, slots, installed } = await addSlots(complete, request, installSlots);
    const moduleOptions = { [moduleName]: optionsWithout(left) };
    const index = await indexInConfig(moduleName, process.cwd());
    if (index !== undefined && left.length > 0) {
      const place = { kit: moduleName, index, options: optionsWithout(left) };
      const state = `It can ask for more slots then. ${installedState(installed)}`;
      await stopToLeaveOut(`The config has ${moduleName} already`, left, [place], state);
    }

    const isNew = !(await isInConfig(moduleName));
    const added = isNew ? [moduleName] : [];
    for (const name of providers) if (!(await isInConfig(name))) added.push(name);
    const shown = isNew ? moduleName : added.join(", ");
    if (added.length > 0) logger.info(`Registering ${shown} in gwen.config.ts …`);

    const isSound = await resolveGwenConfig(process.cwd(), { fresh: true }).then(
      () => true,
      () => false,
    );
    try {
      // It writes at the start of the array: every provider ends up before the module.
      await appendModuleToConfig(added, {
        moduleOptions,
        verify: () => checkConfig(added, isSound),
      });
    } catch (error: unknown) {
      const message = `Failed to register ${shown} in config: ${parseError(error)}`;
      if (!(error instanceof ConfigWriteError)) stop(`${message}\n${installedState(installed)}`);
      const { isLeftChanged, lines } = error;
      const state = isLeftChanged ? "The config is changed." : UNCHANGED;
      const todo = isLeftChanged
        ? "Take these lines out of it"
        : "Write these lines in your config";
      stop(`${message}\n${installedState(installed, state)}\n${todo}:\n\n${lines}`);
    }

    const written = isSound
      ? "installed and registered"
      : "installed, and written in the config, which does not load: the game is not checked";
    logger.success(`✓ ${moduleName} ${isNew ? written : "is in the config"}.`);
    const all = await withTheirNeeds([moduleName, ...providers], process.cwd());
    showChosen(neededBy(all, process.cwd()).chosen);
    await showOptional(request, slots);
    if (!isNew) {
      const { error: rest } = await loadProjectModules(process.cwd(), { fresh: true });
      if (rest) logger.warn(`[GWEN:add] The game does not load yet: ${parseError(rest)}`);
    }
    // The code of the config or of a module can leave a timer, which would keep the command alive.
    process.exit(ExitCode.SUCCESS);
  },
});
