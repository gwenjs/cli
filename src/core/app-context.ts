/**
 * Module-first framework context loader for CLI commands.
 *
 * This module resolves `gwen.config.ts` through `@gwenjs/app`, executes
 * declared module setup functions, and exposes the plugin declarations the
 * app installs itself.
 */

import { GwenApp, resolveGwenConfig, type ResolvedGwenConfig } from "@gwenjs/app/resolve";
import type { PluginDeclaration } from "@gwenjs/schema";
import { logger } from "../utils/logger.js";

/**
 * Resolved module-first framework context.
 */
export interface GwenFrameworkContext {
  /** Fully resolved app-layer configuration. */
  config: ResolvedGwenConfig;
  /**
   * Declarations the generated entry installs first (`gwen:viewports`, `gwen:screen`),
   * from `GwenApp.bootstrapDeclarations`. Modules register declarations, not instances.
   */
  plugins: PluginDeclaration[];
  /** The core build `@gwenjs/app` picked from the modules, from `GwenApp.coreBuild`. */
  coreVariant: string;
  /** Each listed, local and brought module once, with its final options, from `GwenApp.modules`. */
  modules: GwenApp["modules"];
}

/**
 * Load framework context for the given project directory.
 *
 * @param projectDir Absolute project root path.
 * @returns Module-resolved framework context.
 */
export async function loadFrameworkContext(projectDir: string): Promise<GwenFrameworkContext> {
  const config = await resolveGwenConfig(projectDir);
  const app = new GwenApp();
  await app.setupModules(config, { root: projectDir });

  return {
    config,
    plugins: app.bootstrapDeclarations,
    coreVariant: app.coreBuild.build,
    modules: app.modules,
  };
}

/**
 * The modules of the project, from `GwenApp.modules`. Empty when the config does not load. The ones of
 * a project where a `setup` throws are there: a missing plugin is a common cause.
 */
export async function loadProjectModules(projectDir: string): Promise<GwenApp["modules"]> {
  const app = new GwenApp();
  try {
    await app.setupModules(await resolveGwenConfig(projectDir), { root: projectDir });
  } catch (error: unknown) {
    logger.debug("The project does not load:", error);
  }
  return app.modules;
}
