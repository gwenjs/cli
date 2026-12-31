/**
 * Dev server core implementation
 *
 * Starts development server with hot module reloading.
 * Uses Vite internally for file watching and bundling.
 */

import { createServer } from "vite";
import { resolve } from "pathe";
import { logger } from "../utils/logger.js";
import { prepare } from "./prepare/index.js";
import { buildViteConfig } from "../vite-config-builder.js";
import { loadGwenConfig } from "./config.js";
import type { ResolvedGwenConfig } from "@gwenjs/app/resolve";
import { loadFrameworkContext } from "./app-context.js";
import { parseError } from "./types/guards.js";

/**
 * Options for dev server
 *
 * @property {number} [port] - Port to listen on (default: `vite.server.port` of the game, or 3000)
 * @property {boolean} [open] - Auto-open browser on start (default: `vite.server.open` of the game)
 * @property {boolean} [verbose] - Enable verbose logging
 * @property {boolean} [debug] - Enable debug mode
 */
export interface DevOptions {
  projectDir?: string;
  port?: number;
  open?: boolean;
  verbose?: boolean;
  debug?: boolean;
}

/**
 * Start development server
 *
 * Uses Vite internally for hot module reloading.
 * Watches source files and rebuilds on change.
 *
 * @param opts - Development server options
 *
 * @example
 * ```typescript
 * await dev({ port: 3001, open: true });
 * ```
 */
export async function dev(opts: DevOptions = {}): Promise<void> {
  const projectDir = resolve(opts.projectDir ?? process.cwd());

  logger.info("Starting dev server...");

  // 1. Load config to ensure it exists and get path
  let configPath: string;
  let config: ResolvedGwenConfig;
  try {
    const loaded = await loadGwenConfig(projectDir);
    configPath = loaded.configPath;
    config = loaded.config;
    logger.debug("Config loaded successfully for dev server");
  } catch (error: unknown) {
    logger.error(`Failed to load config: ${parseError(error)}`);
    throw error;
  }

  // 1.5. Resolve runtime plugins from modules.
  try {
    const framework = await loadFrameworkContext(projectDir);
    config.plugins = framework.plugins;
  } catch (error: unknown) {
    logger.error(`Module setup failed: ${parseError(error)}`);
    throw error;
  }

  // 2. Run prepare to generate .gwen/ folder (tsconfig, types, index.html)
  logger.debug("Preparing project artifacts...");
  const prepareResult = await prepare({
    projectDir,
    verbose: opts.verbose,
  }).catch((error: unknown) => {
    logger.error(`Failed to prepare project artifacts: ${parseError(error)}`);
    throw error;
  });

  if (!prepareResult.success) {
    logger.error("Failed to prepare project artifacts");
    for (const err of prepareResult.errors) {
      logger.error(`  • ${err}`);
    }
    throw new Error("Prepare failed");
  }

  // 3. Build Vite config, create and start the server
  try {
    const viteConfig = await buildViteConfig(projectDir, configPath, {
      mode: "development",
      port: opts.port,
      open: opts.open,
      debug: opts.debug,
    });
    const server = await createServer(viteConfig);
    await server.listen();

    logger.success("Dev server is running.");
    if (server.config.server.open) {
      logger.debug("Opening browser...");
    }

    server.printUrls();
  } catch (error: unknown) {
    logger.error(`Failed to start dev server: ${parseError(error)}`);
    throw error;
  }
}
