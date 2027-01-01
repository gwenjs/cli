#!/usr/bin/env node
/**
 * @gwenjs/cli — Main entry point
 *
 * CLI entry point using Citty framework.
 * All commands are defined in src/commands/*.ts
 *
 * Supports graceful shutdown via SIGINT/SIGTERM.
 *
 * Usage:
 *   gwen [command] [options]
 *
 * Global options:
 *   --verbose (-v)  Show detailed logs
 *   --debug         Show debug information
 *
 * Commands:
 *   prepare         Generate .gwen/ (tsconfig + types)
 *   dev             Start development server
 *   build           Production build
 *   preview         Preview production build
 *   lint            Lint source code
 *   format          Format source code
 *   info            Show the modules, then the rest of the config
 *
 * @example
 * ```bash
 * gwen --help
 * gwen prepare --help
 * gwen dev --port 3001 --open
 * gwen build --verbose
 * ```
 */

import process from "node:process";
import { defineCommand, runMain, showUsage } from "citty";
import { logger } from "./utils/logger.js";
import { VERSION } from "./utils/constants.js";
import { endBySignal, reachEnd, watchEnd } from "./utils/end.js";
import { watchRefusals } from "./utils/refused-promise.js";

/**
 * Graceful shutdown handler
 * Stops any pending operations on SIGINT/SIGTERM
 */
const cleanup = (_signal: NodeJS.Signals, number: number) => {
  logger.info("Shutting down gracefully...");
  endBySignal(128 + number);
};

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);

/**
 * Main CLI command definition
 * Acts as a dispatcher to all subcommands
 */
const main = defineCommand({
  meta: {
    name: "gwen",
    version: VERSION,
    description: "GWEN Game Engine CLI — dev, build, and manage game projects",
  },
  // Each one is loaded when it is asked. The help loads them all, to say what they do.
  subCommands: {
    init: async () => (await import("./commands/init.js")).initCommand,
    dev: async () => (await import("./commands/dev.js")).default,
    build: async () => (await import("./commands/build.js")).default,
    prepare: async () => (await import("./commands/prepare.js")).default,
    preview: async () => (await import("./commands/preview.js")).default,
    add: async () => (await import("./commands/add.js")).addCommand,
    eject: async () => (await import("./commands/eject.js")).ejectCommand,
    scaffold: async () => (await import("./commands/scaffold/index.js")).default,
    lint: async () => (await import("./commands/lint.js")).default,
    format: async () => (await import("./commands/format.js")).default,
    info: async () => (await import("./commands/info.js")).default,
    doctor: async () => (await import("./commands/doctor.js")).doctorCommand,
  },
});

/**
 * Run the CLI
 * runMain handles:
 * - Usage generation
 * - Error handling
 * - Process exit codes
 */
watchEnd(process.argv.slice(2));
watchRefusals(process.argv.slice(2));
runMain(main, {
  // `--help` ends the process itself, just after this.
  showUsage: async (command, parent) => {
    await showUsage(command, parent);
    reachEnd();
  },
})
  .then(reachEnd)
  .catch((error) => {
    logger.error("Fatal error:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
