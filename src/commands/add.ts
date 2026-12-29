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
 * Then the packages that the module needs beside it are installed, in its ranges. A version of the
 * game changes only after a yes (or `--yes`). The config is written last.
 *
 * When a kit of the game already brings the module, the config does not change: the command shows
 * the call of the kit where the options of the module go.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { loadRawGwenConfig } from "@gwenjs/app/resolve";
import { consola } from "consola";
import { defineCommand } from "citty";
import { readPackageJSON } from "pkg-types";
import { loadProjectModules } from "../core/app-context.js";
import { bringersOf, packageDir, versionInUse, type Bringer } from "../core/brought-module.js";
import { describeIssue, kitPackages, toInstall } from "../core/kit-packages.js";
import { parseError } from "../core/types/guards.js";
import { entryName } from "../utils/config-entry.js";
import { logger } from "../utils/logger.js";
import { detectPackageManager, installCommand, runInstall } from "../utils/package-manager.js";
import { appendModuleToConfig, readConfiguredModules } from "../utils/config-writer.js";
import { getModules, type GwenModule } from "../utils/module-registry.js";
import { analyseRequirements } from "../utils/requirements.js";
import { ExitCode } from "../utils/constants.js";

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

/** The `package.json` of the game lists `name`. */
async function isListed(name: string): Promise<boolean> {
  const manifest = await readPackageJSON(process.cwd()).catch(() => undefined);
  const { dependencies, devDependencies, optionalDependencies } = manifest ?? {};
  return name in { ...dependencies, ...devDependencies, ...optionalDependencies };
}

/** @param onError - What to say after the error of the package manager. */
async function install(
  names: string[],
  dev: boolean,
  onError = () => "The config is unchanged.",
): Promise<void> {
  logger.info(`Installing ${names.join(", ")} …`);
  try {
    await runInstall(names, { dev });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[GWEN:add] Failed to install ${names.join(", ")}: ${message}\n${onError()}`);
    process.exit(ExitCode.ERROR_UNKNOWN);
  }
}

/** The line to type, for a shell: a range can have a space, a `>` or a `|`. */
function shellCommand(packages: string[], dev: boolean): string {
  const { pm, args } = installCommand(packages, { dev });
  return [pm, ...args.map((arg) => (packages.includes(arg) ? `"${arg}"` : arg))].join(" ");
}

/**
 * npm refuses a package when the game has one out of its range, where the others install it. npm
 * says the range, and takes the two in one command.
 */
function onInstallError(kit: string, dev: boolean): string {
  const unchanged = "The config is unchanged.";
  if (detectPackageManager() !== "npm") return unchanged;
  const command = shellCommand([kit, "<package>@<range>"], dev);
  return (
    `${unchanged} When npm says ERESOLVE, a package of the game is out of the range of ${kit}: ` +
    `run ${command}, then this command again.`
  );
}

/** Installs what `kit` needs beside it. Ends the command when the kit cannot be complete. */
async function completeKit(kit: string, dev: boolean, assumeYes: boolean): Promise<void> {
  const state = `${kit} is installed. The config is unchanged.`;
  const { missing, clashing } = kitPackages(kit, process.cwd());
  if (clashing.length > 0) {
    logger.warn(
      `[GWEN:add] The game has packages that do not go with ${kit}:\n` +
        clashing.map((issue) => `  ${describeIssue(issue)}`).join("\n"),
    );
    if (!assumeYes && !(await confirmChange())) {
      const command = `gwen add ${kit}${dev ? " --dev" : ""} --yes`;
      logger.error(`[GWEN:add] ${state} To change these versions, run "${command}".`);
      process.exit(ExitCode.ERROR_UNKNOWN);
    }
  }
  const wanted = [...missing, ...clashing].map(toInstall);
  if (wanted.length === 0) return;
  await install(wanted, dev, () => state);

  const after = kitPackages(kit, process.cwd());
  const left = [...after.missing, ...after.clashing];
  if (left.length === 0) return;
  logger.error(
    `[GWEN:add] ${state} After the install, these packages still do not go with it:\n` +
      left.map((issue) => `  ${describeIssue(issue)}`).join("\n"),
  );
  process.exit(ExitCode.ERROR_UNKNOWN);
}

/** Outside a terminal, nothing is chosen for the author. */
async function confirmChange(): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const question = "Change these versions in the game?";
  return (await consola.prompt(question, { type: "confirm" })) === true;
}

/** Names the packages that `kit` works without, with the command that adds each one. */
function showOptional(kit: string, dev: boolean): void {
  for (const issue of kitPackages(kit, process.cwd()).optional) {
    const command = shellCommand([toInstall(issue)], dev);
    logger.info(`${kit} works without ${issue.package}. To add it: ${command}`);
  }
}

/** Says who brings `plugin`, and where its options go. */
async function showBringers(plugin: string, bringers: readonly Bringer[]): Promise<void> {
  const names = [...new Set(bringers.map(({ by }) => by))].join(", ");
  logger.success(`${plugin} is already in the game, brought by ${names}. The config is unchanged.`);
  const places = bringers.flatMap(({ place }) => place ?? []);
  if (places.length === 0) return;
  const { configFile } = await loadRawGwenConfig(process.cwd());
  const text = await fs.readFile(path.resolve(configFile), "utf8");
  const lines = await Promise.all(
    places.map(async ({ kit, index, options }) => {
      const name = await entryName(text, index);
      return name === undefined ? `  ${options}  // for ${kit}` : `  ${name}(${options})`;
    }),
  );
  logger.info(
    `To set its options, write them in ${path.basename(configFile)}` +
      `${lines.length === 1 ? "" : ", in one of these places"}. ` +
      `Keep the options that are already there.\n\n${lines.join("\n")}\n`,
  );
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
        "Ask nothing: install the single official provider of an unmet service, and change the versions of the game that a kit refuses",
      default: false,
    },
  },
  async run({ args }) {
    const moduleName = args.module as string;
    const isDev = args.dev as boolean;
    const assumeYes = args.yes as boolean;

    // Validate against the module registry (non-fatal — unofficial packages are allowed).
    const registryModules = await getModules();
    const isKnown = registryModules.some((m) => m.npm === moduleName);
    if (!isKnown) {
      logger.warn(
        `[GWEN:add] "${moduleName}" is not in the GWEN module registry. Proceeding anyway.`,
      );
    }

    const { modules, error } = await loadProjectModules(process.cwd());
    const bringers = bringersOf(moduleName, modules);
    if (bringers.length > 0) {
      if (!(await isListed(moduleName))) {
        const version = await versionInUse(moduleName, modules, process.cwd());
        if (version !== undefined) await install([`${moduleName}@${version}`], isDev);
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
    if (modules.length === 0 && error !== undefined) {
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

    const isInstalled =
      (await isListed(moduleName)) && (await packageDir(moduleName, process.cwd())) !== undefined;
    const names = isInstalled ? providers : [moduleName, ...providers];
    if (names.length > 0) {
      await install(names, isDev, () => onInstallError(moduleName, isDev));
    }
    await completeKit(moduleName, isDev, assumeYes);

    logger.info(`Registering ${moduleName} in gwen.config.ts …`);

    try {
      // `appendModuleToConfig` writes at the start of the array: the consumer first, then each
      // provider, so every provider ends up listed before the module that requires it.
      await appendModuleToConfig(moduleName);
      for (const provider of providers) await appendModuleToConfig(provider);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[GWEN:add] Failed to register ${moduleName} in config: ${message}`);
      process.exit(ExitCode.ERROR_UNKNOWN);
    }

    logger.success(`✓ ${moduleName} installed and registered.`);
    showOptional(moduleName, isDev);
    // The code of the config or of a module can leave a timer, which would keep the command alive.
    process.exit(ExitCode.SUCCESS);
  },
});
