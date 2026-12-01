/**
 * Configuration loader using @gwenjs/app/resolve.
 */

import path from "node:path";
import { loadRawGwenConfig, resolveGwenConfig, type ResolvedGwenConfig } from "@gwenjs/app/resolve";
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
 * validates the config once. {@link loadRawGwenConfig} gives the absolute file path.
 *
 * @param options - Loading options or cwd path.
 * @returns Resolved configuration and absolute config path.
 */
export async function loadGwenConfig(
  options: LoadConfigOptions | string,
): Promise<LoadConfigResult> {
  const cwd = typeof options === "string" ? options : options.cwd;

  logger.debug("Loading config from:", cwd);

  const config = await resolveGwenConfig(cwd);
  const { configFile } = await loadRawGwenConfig(cwd);
  const configPath = path.isAbsolute(configFile) ? configFile : path.resolve(cwd, configFile);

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
