/**
 * Module-first framework context loader for CLI commands.
 *
 * This module resolves `gwen.config.ts` through `@gwenjs/app`, executes
 * declared module setup functions, and exposes the plugin declarations the
 * app installs itself.
 */

import { GwenApp, resolveGwenConfig, type ResolvedGwenConfig } from "@gwenjs/app/resolve";
import type { PluginDeclaration } from "@gwenjs/schema";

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
