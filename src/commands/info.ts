/**
 * `gwen info` command
 *
 * Shows the modules of the project, as a tree with their final options, then the rest of
 * `gwen.config.ts`. `--json` gives the same content as JSON.
 *
 * @example
 * ```bash
 * gwen info
 * gwen info --json | jq '.modules'
 * ```
 */

import { defineCommand } from "citty";
import { setLogLevel, logger } from "../utils/logger.js";
import { GLOBAL_ARGS } from "../utils/args.js";
import { ExitCode } from "../utils/constants.js";
import { loadFrameworkContext } from "../core/app-context.js";
import { loadGwenConfig } from "../core/config.js";
import { infoText, projectInfo } from "../core/project-info.js";
import { parseError } from "../core/types/guards.js";

export default defineCommand({
  meta: {
    name: "info",
    description: "Show the modules of the project and its config",
  },
  args: {
    ...GLOBAL_ARGS,
    json: { type: "boolean", description: "Print JSON", default: false },
  },
  async run({ args }) {
    setLogLevel({ verbose: args.verbose, debug: args.debug });

    // Another program can read stdout: what a module or the logger writes there goes to stderr.
    const print = process.stdout.write.bind(process.stdout);
    process.stdout.write = process.stderr.write.bind(process.stderr);

    logger.debug("Starting info command");

    try {
      const { configPath } = await loadGwenConfig(process.cwd());
      const { config, modules } = await loadFrameworkContext(process.cwd());
      const info = projectInfo(configPath, config, modules);
      print(`${args.json ? JSON.stringify(info, null, 2) : infoText(info)}\n`);
    } catch (error: unknown) {
      logger.error("Failed to load config:", parseError(error));
      process.exit(ExitCode.ERROR_CONFIG);
    }
  },
});
