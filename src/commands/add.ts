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
 */

import { consola } from "consola";
import { defineCommand } from "citty";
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

    const providers = await resolveProviders(
      registryModules.find((m) => m.npm === moduleName),
      registryModules,
      assumeYes,
    );

    logger.info(`Installing ${[moduleName, ...providers].join(", ")} …`);

    try {
      await runInstall([moduleName, ...providers], { dev: isDev });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[GWEN:add] Failed to install ${moduleName}: ${message}`);
      process.exit(ExitCode.ERROR_UNKNOWN);
    }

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
  },
});
