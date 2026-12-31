/**
 * @gwenjs/cli — Builder
 *
 * Build orchestration for GWEN projects.
 * Pipeline:
 *  1. Load and validate config
 *  2. Prepare project artifacts
 *  3. Run Vite build, which checks the output folder, writes the manifest JSON and emits the WASM of the core variant
 *
 * @example
 * ```typescript
 * import { build } from '@gwenjs/cli';
 * const result = await build({ mode: 'release' });
 * if (result.success) {
 *   console.log('Build complete!');
 * }
 * ```
 */

import { resolve, join } from "pathe";
import { loadGwenConfig } from "../config.js";
import { prepare } from "../prepare/index.js";
import { logger } from "../../utils/logger.js";
import { createBuildContext, getDuration, type BuildContext } from "./context.js";
import { runViteBuild } from "./vite.js";
import { loadFrameworkContext } from "../app-context.js";
import { parseError } from "../types/guards.js";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface BuildOptions {
  /**
   * Project root directory (default: process.cwd())
   */
  projectDir?: string;
  /**
   * Output directory. It wins over `vite.build.outDir` of the config (default: that one, or <projectDir>/dist)
   */
  outDir?: string;
  /**
   * Build mode: 'release' (optimized) or 'debug' (faster)
   */
  mode?: "release" | "debug";
  /**
   * Skip actual building (for testing)
   */
  dryRun?: boolean;
}

export interface BuildResult {
  success: boolean;
  errors: string[];
  warnings: string[];
  durationMs: number;
}

// ── Main Build Function ──────────────────────────────────────────────────────

/**
 * Build a GWEN project for production
 *
 * @param options - Build configuration
 * @returns Build result with success/errors/warnings
 */
export async function build(options: BuildOptions = {}): Promise<BuildResult> {
  const projectDir = resolve(options.projectDir ?? process.cwd());
  const outDir = resolve(options.outDir ?? join(projectDir, "dist"));
  const mode = options.mode ?? "release";
  const dryRun = options.dryRun ?? false;

  const ctx = createBuildContext(projectDir, outDir, mode, dryRun);
  ctx.isOutDirAsked = options.outDir !== undefined;

  logger.info(`Building project: ${projectDir}`);
  logger.debug(`Output directory: ${outDir}`);
  logger.debug(`Mode: ${mode}`);

  try {
    await loadConfig(ctx);
    await prepareBuildArtifacts(ctx);
    await runViteBuild(ctx);
  } catch (error: unknown) {
    ctx.errors.push(parseError(error));
  }

  const result: BuildResult = {
    success: ctx.errors.length === 0,
    errors: ctx.errors,
    warnings: ctx.warnings,
    durationMs: getDuration(ctx),
  };

  if (result.success) {
    logger.success(`Build complete in ${result.durationMs}ms`);
  } else {
    logger.error(`Build failed with ${result.errors.length} error(s)`);
    for (const e of result.errors) {
      logger.error(`  • ${e}`);
    }
  }

  return result;
}

// ── Pipeline Steps ────────────────────────────────────────────────────────────

/**
 * Load and validate project config
 */
async function loadConfig(ctx: BuildContext): Promise<void> {
  logger.info("Loading configuration...");

  try {
    const loaded = await loadGwenConfig(ctx.projectDir);
    ctx.config = loaded.config;
    ctx.configPath = loaded.configPath;

    // Always: a module of src/modules is not in `config.modules`, and it can name the core variant.
    const framework = await loadFrameworkContext(ctx.projectDir);
    if (ctx.config.modules.length > 0) ctx.config.plugins = framework.plugins;
    ctx.config.engine.variant = framework.coreVariant;
    logger.info(`Core variant: ${framework.coreVariant}`);

    logger.debug("Config loaded and validated");
  } catch (error: unknown) {
    throw new Error(`Config loading failed: ${parseError(error)}`);
  }
}

/**
 * Prepare project artifacts
 */
async function prepareBuildArtifacts(ctx: BuildContext): Promise<void> {
  if (ctx.dryRun) return;

  logger.info("Preparing project artifacts...");
  const prepareResult = await prepare({
    projectDir: ctx.projectDir,
    verbose: ctx.mode === "release",
  });

  if (!prepareResult.success) {
    const errors = prepareResult.errors.join("; ");
    throw new Error(`Prepare failed: ${errors}`);
  }
}

export type { BuildContext } from "./context.js";
