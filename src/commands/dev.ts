/**
 * `gwen dev` command
 *
 * Starts development server with hot module reloading.
 *
 * @example
 * ```bash
 * gwen dev
 * gwen dev --port 3001 --open
 * gwen dev --verbose
 * ```
 */

import { defineCommand } from "citty";
import { setLogLevel, logger } from "../utils/logger.js";
import { GLOBAL_ARGS, parsePort } from "../utils/args.js";
import { DEFAULT_PORT_DEV, ExitCode } from "../utils/constants.js";
import { dev as coreDev } from "../core/dev.js";
import { parseError } from "../core/types/guards.js";

const ANSI_VIOLET = "\x1b[95m";
const ANSI_RESET = "\x1b[0m";

const GWEN_ASCII_COMPACT = [
  `${ANSI_VIOLET}******************************************`,
  "*   *****    *     *   ******    *    *  *",
  "*  *         *  *  *   *         **   *  *",
  "*  *  ***    * * * *   ****      * *  *  *",
  "*  *    *    **   **   *         *  * *  *",
  "*   *****    *     *   ******    *   **  *",
  `******************************************${ANSI_RESET}`,
].join("\n");

// Switch between banners here.
const GWEN_ASCII = GWEN_ASCII_COMPACT;

export default defineCommand({
  meta: {
    name: "dev",
    description: "Start development server with hot reload",
  },
  args: {
    ...GLOBAL_ARGS,
    port: {
      type: "string",
      alias: "p",
      // No `default`: it would hide the port that the game sets.
      description: `HTTP server port (default: the one of the game, or ${DEFAULT_PORT_DEV})`,
    },
    open: {
      type: "boolean",
      alias: "o",
      description: "Auto-open browser on start",
    },
  },
  async run({ args }) {
    setLogLevel({ verbose: args.verbose, debug: args.debug });

    // Validate port with lightweight runtime checks
    let port: number | undefined;
    try {
      if (args.port !== undefined) port = parsePort(args.port);
    } catch (error: unknown) {
      logger.error("Invalid port:", parseError(error));
      process.exit(ExitCode.ERROR_VALIDATION);
    }

    // Keep the banner as the very first visible output of `gwen dev`.
    logger.log(GWEN_ASCII);

    try {
      await coreDev({
        port,
        open: args.open,
        debug: args.debug,
        verbose: args.verbose,
      });
    } catch (error: unknown) {
      // The dev server says its error. The stack is for `--debug`: the logger would add its own.
      if (args.debug) console.error(error);
      process.exit(ExitCode.ERROR_UNKNOWN);
    }
  },
});
