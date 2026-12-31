/** What the author asked to `gwen add`, and what each step of it says. */

import { logger } from "../utils/logger.js";
import { ExitCode } from "../utils/constants.js";

/** What the author typed. */
export interface AddRequest {
  readonly module: string;
  readonly dev: boolean;
  readonly yes: boolean;
  /** The slots of `--without`. Undefined when it is not there. */
  readonly without: readonly string[] | undefined;
  /** What to say at each end: the modules that are there, and each package that the command installed. */
  readonly installed: Set<string>;
}

export const UNCHANGED = "The config is unchanged.";
export const installedState = ({ installed }: AddRequest, config = UNCHANGED) =>
  `${installed.size > 0 ? `Installed: ${[...installed].join(", ")}` : "The command installed nothing"}. ${config}`;

/** The command to type again, with `answer`, `--yes` or `--without camera`. */
export const again = ({ module, dev }: AddRequest, answer: string) =>
  `"gwen add ${module}${dev ? " --dev" : ""} ${answer}"`;

export function stop(message: string): never {
  logger.error(`[GWEN:add] ${message}`);
  process.exit(ExitCode.ERROR_UNKNOWN);
}
