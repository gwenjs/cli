/**
 * Build context
 * Maintains state during the build pipeline
 */

import type { ResolvedGwenConfig } from "@gwenjs/app/resolve";

export interface BuildContext {
  projectDir: string;
  /** The folder that the command asks for. The config can name another one when it asks for none. */
  outDir: string;
  /** `--out-dir` was given: it wins over the config of the game. */
  isOutDirAsked?: boolean;
  mode: "release" | "debug";
  dryRun: boolean;
  config?: ResolvedGwenConfig;
  configPath?: string;
  errors: string[];
  warnings: string[];
  startTime: number;
}

/**
 * Create initial build context
 */
export function createBuildContext(
  projectDir: string,
  outDir: string,
  mode: "release" | "debug",
  dryRun: boolean,
): BuildContext {
  return {
    projectDir,
    outDir,
    mode,
    dryRun,
    errors: [],
    warnings: [],
    startTime: Date.now(),
  };
}

/**
 * Get duration in milliseconds
 */
export function getDuration(ctx: BuildContext): number {
  return Date.now() - ctx.startTime;
}
