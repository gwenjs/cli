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
import { bringersOf, versionInUse, type Bringer } from "../core/brought-module.js";
import { parseError } from "../core/types/guards.js";
import { entryName } from "../utils/config-entry.js";
import { logger } from "../utils/logger.js";
import { runInstall } from "../utils/package-manager.js";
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

async function install(names: string[], dev: boolean): Promise<void> {
  logger.info(`Installing ${names.join(", ")} …`);
  try {
    await runInstall(names, { dev });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[GWEN:add] Failed to install ${names[0]}: ${message}`);
    process.exit(ExitCode.ERROR_UNKNOWN);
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
      description: "Install the single official provider of an unmet service without asking",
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

    await install([moduleName, ...providers], isDev);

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
    // The code of the config or of a module can leave a timer, which would keep the command alive.
    process.exit(ExitCode.SUCCESS);
  },
});
