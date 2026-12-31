/**
 * `gwen lint` command
 *
 * Lint source code with oxlint.
 * Can auto-fix issues with --fix flag.
 *
 * @example
 * ```bash
 * gwen lint
 * gwen lint --fix
 * gwen lint --fix --verbose
 * ```
 */

import { defineCommand } from "citty";
import { setLogLevel, logger } from "../utils/logger.js";
import { GLOBAL_ARGS } from "../utils/args.js";
import { lint as coreLint } from "../core/lint.js";

export default defineCommand({
  meta: {
    name: "lint",
    description: "Lint source code with oxlint",
  },
  args: {
    ...GLOBAL_ARGS,
    fix: {
      type: "boolean",
      description: "Auto-fix lint errors",
    },
    path: {
      type: "string",
      description: "Path to lint",
      default: "src",
    },
  },
  async run({ args }) {
    setLogLevel({ verbose: args.verbose, debug: args.debug });

    logger.debug("Starting lint");

    const result = await coreLint({
      fix: args.fix,
      path: args.path,
    });

    if (result.output) console.log(result.output);
    if (result.error) logger.error(`[GWEN:lint] ${result.error}`);

    if (!result.success) {
      process.exit(result.exitCode);
    }

    logger.success("Linting complete");
  },
});
