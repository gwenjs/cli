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
}

export const UNCHANGED = "The config is unchanged.";
/** What to say while `gwen add` has installed nothing. */
export const NOTHING = `Nothing is installed. ${UNCHANGED}`;
export const installedState = (names: readonly string[], config = UNCHANGED) =>
  `Installed: ${[...new Set(names)].join(", ")}. ${config}`;

/** The command to type again, with `answer`, `--yes` or `--without camera`. */
export const again = ({ module, dev }: AddRequest, answer: string) =>
  `"gwen add ${module}${dev ? " --dev" : ""} ${answer}"`;

export function stop(message: string): never {
  logger.error(`[GWEN:add] ${message}`);
  process.exit(ExitCode.ERROR_UNKNOWN);
}
