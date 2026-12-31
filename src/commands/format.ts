/**
 * `gwen format` command
 *
 * Format source code with oxfmt.
 *
 * @example
 * ```bash
 * gwen format
 * gwen format --check
 * gwen format --check --verbose
 * ```
 */

import { defineCommand } from "citty";
import { setLogLevel, logger } from "../utils/logger.js";
import { GLOBAL_ARGS } from "../utils/args.js";
import { format as coreFormat } from "../core/format.js";

export default defineCommand({
  meta: {
    name: "format",
    description: "Format source code with oxfmt",
  },
  args: {
    ...GLOBAL_ARGS,
    check: {
      type: "boolean",
      description: "Check format without writing",
    },
    path: {
      type: "string",
      description: "Path to format",
      default: "src",
    },
  },
  async run({ args }) {
    setLogLevel({ verbose: args.verbose, debug: args.debug });

    logger.debug("Starting format");

    const result = await coreFormat({
      check: args.check,
      path: args.path,
    });

    if (result.output) console.log(result.output);
    if (result.error) logger.error(`[GWEN:format] ${result.error}`);

    if (!result.success) {
      process.exit(result.exitCode);
    }

    logger.success("Formatting complete");
  },
});
