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

import { resolveGwenConfig } from "@gwenjs/app/resolve";
import { defineCommand } from "citty";
import { isReady, issuesAbove } from "../core/apart-game.js";
import { loadProjectModules } from "../core/app-context.js";
import { bringersOf, versionInUse } from "../core/brought-module.js";
import { isAbsent, neededBy, toInstallBeside, withTheirNeeds } from "../core/needed-packages.js";
import { peerFolder } from "../core/peer-packages.js";
import { parseError } from "../core/types/guards.js";
import { indexInConfig, optionsWithout } from "../core/optional-slots.js";
import { endCommand } from "../utils/end.js";
import { logger } from "../utils/logger.js";
import { appendModuleToConfig, ConfigWriteError } from "../utils/config-writer.js";
import { getModules } from "../utils/module-registry.js";
import { installedState, NOTHING, stop, UNCHANGED, type AddRequest } from "./add-request.js";
import { addSlots, readWithout } from "./add-slots.js";
import { checkConfig, isInConfig, isListed, isPeer, packagesOf } from "./add-game.js";
import {
  acceptChanges,
  completeModules,
  install,
  installModules,
  installNeeded,
  installSlots,
  showChosen,
} from "./add-install.js";
import { resolveProviders } from "./add-providers.js";
import { leaveOutInKit, showBringers, showOptional, stopToLeaveOut } from "./add-show.js";

/**
 * The modules of the game. A build that refuses the game for `module`, or for what it needs, does not
 * give them: these packages are installed first, then the game says if a kit brings `module`. `state`
 * says what is installed.
 */
async function loadModules(request: AddRequest) {
  const { module } = request;
  let game = await loadProjectModules(process.cwd());
  let state = NOTHING;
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
  return { ...game, state };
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
    const { modules, error, state: before } = await loadModules(request);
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
      endCommand();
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
      before,
    );

    const isInstalled = isListed(moduleName) && (await isReady(moduleName, process.cwd()));
    const names = isInstalled ? providers : [moduleName, ...providers];
    if (names.length > 0) await installModules(names, request, before);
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
    endCommand();
  },
});
