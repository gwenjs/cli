/**
 * Safe process execution using Execa
 *
 * Execa provides better error handling and security than spawnSync.
 * All commands run with shell: false by default (prevents injection).
 */

import { execa, ExecaError } from "execa";
import { parseError } from "../core/types/guards.js";
import { logger } from "./logger.js";

export interface ExecResult {
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  /** Why the command did not start, or was stopped. Absent when it ended by itself. */
  failure?: string;
}

/**
 * Execute command safely (no shell interpretation)
 *
 * @param command - Command to execute (binary name)
 * @param args - Arguments array (passed safely, not through shell)
 * @param options - Execution options
 * @returns Execution result with stdout/stderr
 *
 * @example
 * ```typescript
 * const result = await execSafe('oxlint', ['--fix', 'src']);
 * if (result.success) {
 *   console.log('Linting passed');
 * }
 * ```
 */
export async function execSafe(
  command: string,
  args: string[],
  options?: { cwd?: string; stdio?: "inherit" | "pipe"; env?: Record<string, string> },
): Promise<ExecResult> {
  try {
    logger.trace(`Executing: ${command} ${args.join(" ")}`);

    const result = await execa(command, args, {
      cwd: options?.cwd,
      stdio: options?.stdio ?? "pipe",
      env: options?.env,
      shell: false, // ← Secure by default (no shell interpretation)
    });

    return {
      success: true,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      exitCode: 0,
    };
  } catch (error: unknown) {
    logger.trace("Command failed:", parseError(error));
    // What execa throws holds what the command printed, and its exit code if it ended by itself.
    const ended = error instanceof ExecaError ? error : undefined;
    return {
      success: false,
      stdout: textOf(ended?.stdout),
      stderr: textOf(ended?.stderr),
      exitCode: ended?.exitCode ?? 1,
      ...(ended?.exitCode === undefined && {
        failure: ended?.shortMessage ?? parseError(error),
      }),
    };
  }
}

/** The output of a command, or an empty text when it was not kept. */
const textOf = (output: unknown): string => (typeof output === "string" ? output : "");
