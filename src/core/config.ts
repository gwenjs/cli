/**
 * Configuration loader using @gwenjs/app/resolve.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  AppErrorCodes,
  GwenAppConfigError,
  loadRawGwenConfig,
  resolveCoreBuild,
  resolveGwenConfig,
  resolveModuleEntry,
  type ResolvedGwenConfig,
} from "@gwenjs/app/resolve";
import { isGwenModuleCall, validateGwenModule } from "@gwenjs/kit/module";
import { type AnyGwenModule, GwenError } from "@gwenjs/schema";
import { loadConfig } from "c12";
import { logger } from "../utils/logger.js";
import { parseError } from "./types/guards.js";

export interface LoadConfigResult {
  config: ResolvedGwenConfig;
  configPath: string;
}

export interface LoadConfigOptions {
  /** Current working directory */
  cwd: string;
}

/**
 * Load and resolve GWEN configuration.
 *
 * Uses {@link resolveGwenConfig} from `@gwenjs/app/resolve`: it loads, merges and
 * validates the config once. {@link loadRawGwenConfig} gives the absolute file path
 * and the `engine.variant` the user wrote. `engine.variant` is then the core build
 * {@link resolveCoreBuild} picks from the `meta.coreBuild` of the declared modules.
 * No module `setup` runs.
 *
 * @param options - Loading options or cwd path.
 * @returns Resolved configuration and absolute config path.
 * @throws {GwenAppConfigError} `APP:CONFIG_CONFLICT` when the modules declare different
 *   core builds, or the written `engine.variant` differs from the declared one.
 * @throws {GwenError} `APP:MODULE_LOAD_FAILED` when a module declared by name cannot be loaded from
 *   `<cwd>/node_modules`. `APP:MODULE_ENTRY_MISSING` when it has no `./module` export.
 */
export async function loadGwenConfig(
  options: LoadConfigOptions | string,
): Promise<LoadConfigResult> {
  const cwd = typeof options === "string" ? options : options.cwd;

  logger.debug("Loading config from:", cwd);

  const config = await resolveGwenConfig(cwd);
  const raw = await loadRawGwenConfig(cwd);
  const configPath = path.isAbsolute(raw.configFile)
    ? raw.configFile
    : path.resolve(cwd, raw.configFile);

  const loaded: { mod: AnyGwenModule }[] = [];
  for (const entry of config.modules) {
    // A module value carries its module: only a name is imported from node_modules.
    const mod =
      typeof entry === "string"
        ? await loadModuleMeta(cwd, entry)
        : isGwenModuleCall(entry)
          ? entry.module
          : entry;
    loaded.push({ mod });
  }
  const picked = resolveCoreBuild(loaded, raw.config.engine?.variant);
  if (picked.issues.length > 0) {
    throw new GwenAppConfigError(configPath, picked.issues);
  }
  config.engine.variant = picked.resolution.build;

  logger.debug(`[loadGwenConfig] Found config file: ${configPath}`);

  return {
    config,
    configPath,
  };
}

/**
 * Imports the `./module` export of `<root>/node_modules/<name>`, the rule of
 * `resolveModuleEntry`, and checks it is a GWEN module. Its `setup` does not run.
 */
async function loadModuleMeta(root: string, name: string): Promise<AnyGwenModule> {
  let value: unknown;
  try {
    value = await import(pathToFileURL(resolveModuleEntry(root, name)).href);
  } catch (cause: unknown) {
    if (cause instanceof GwenError) throw cause;
    throw new GwenError(
      AppErrorCodes.MODULE_LOAD_FAILED,
      `Failed to load module "${name}". ` +
        `Check that the package is installed and the name is spelled correctly. ` +
        `Cause: ${parseError(cause)}`,
      { cause },
    );
  }
  const definition: unknown =
    (typeof value === "object" && value !== null && "default" in value
      ? value.default
      : undefined) ?? value;
  validateGwenModule(definition, name);
  return definition;
}

/**
 * Find config file without loading it (for info command)
 */
export async function findConfigFile(cwd: string): Promise<string | null> {
  try {
    const { configFile } = await loadConfig({
      name: "gwen",
      cwd,
    });
    return configFile ?? null;
  } catch (error: unknown) {
    logger.debug(`findConfigFile failed: ${parseError(error)}`);
    return null;
  }
}
