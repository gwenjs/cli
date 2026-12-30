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

export interface LoadedProject {
  readonly app: GwenApp;
  /** Absent when `gwen.config.ts` does not load. */
  readonly config?: ResolvedGwenConfig;
  /** What stopped the load of the config, or of the modules. */
  readonly error?: unknown;
}

/**
 * Loads the project, and runs the `setup` of its modules. Never throws.
 *
 * @param options.fresh - Reads the config again. A process loads it once without this.
 */
export async function loadProject(
  projectDir: string,
  options: { readonly fresh?: boolean } = {},
): Promise<LoadedProject> {
  const app = new GwenApp();
  let config: ResolvedGwenConfig | undefined;
  try {
    config = await resolveGwenConfig(projectDir, options);
    await app.setupModules(config, { root: projectDir });
    return { app, config };
  } catch (error: unknown) {
    return { app, ...(config && { config }), error };
  }
}

/**
 * The modules of the project, from `GwenApp.modules`, and the error that stopped the load. A `setup`
 * that throws comes after the modules are known: a missing plugin is a common cause.
 */
export async function loadProjectModules(
  ...args: Parameters<typeof loadProject>
): Promise<{ modules: GwenApp["modules"]; error?: unknown }> {
  const { app, ...rest } = await loadProject(...args);
  return { modules: app.modules, ...rest };
}
