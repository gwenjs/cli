/**
 * Configuration loader using @gwenjs/app/resolve.
 */

import path from "node:path";
import {
  GwenAppConfigError,
  loadRawGwenConfig,
  resolveCoreBuild,
  resolveGwenConfig,
  type ResolvedGwenConfig,
} from "@gwenjs/app/resolve";
import { isGwenModuleCall } from "@gwenjs/kit/module";
import type { AnyGwenModule } from "@gwenjs/schema";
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
    // A module value carries its module: `resolveGwenConfig` refuses a module name.
    const mod = isGwenModuleCall(entry) ? entry.module : entry;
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
