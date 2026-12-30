/**
 * `gwen preview` command
 *
 * Preview the production build locally.
 *
 * @example
 * ```bash
 * gwen preview
 * gwen preview --port 4174
 * ```
 */

import { defineCommand } from "citty";
import { setLogLevel, logger } from "../utils/logger.js";
import { GLOBAL_ARGS, parsePort } from "../utils/args.js";
import { DEFAULT_PORT_PREVIEW, ExitCode } from "../utils/constants.js";
import { loadGwenConfig } from "../core/config.js";
import { parseError } from "../core/types/guards.js";

export default defineCommand({
  meta: {
    name: "preview",
    description: "Preview production build",
  },
  args: {
    ...GLOBAL_ARGS,
    port: {
      type: "string",
      alias: "p",
      // No `default`: it would hide the port that the game sets.
      description: `Preview server port (default: the one of the game, or ${DEFAULT_PORT_PREVIEW})`,
    },
  },
  async run({ args }) {
    setLogLevel({ verbose: args.verbose as boolean, debug: args.debug as boolean });

    // Validate port with lightweight runtime checks
    let port: number | undefined;
    try {
      if (args.port !== undefined) port = parsePort(args.port);
    } catch (error: unknown) {
      logger.error("Invalid port:", parseError(error));
      process.exit(ExitCode.ERROR_VALIDATION);
    }

    logger.info("Starting preview server...");

    try {
      const { preview } = await import("vite");
      const { buildViteConfig } = await import("../vite-config-builder.js");
      // The config of the build: it holds the `base` that the built page is made for.
      const projectDir = process.cwd();
      const { configPath } = await loadGwenConfig(projectDir);
      const config = await buildViteConfig(projectDir, configPath, { mode: "production", port });
      const server = await preview(config);

      // Vite gives no local address when the game sets a host of the network.
      const { local = [], network = [] } = server.resolvedUrls ?? {};
      // Other repositories wait for "Preview ready at" on stdout before they open the game (Playwright,
      // `wait: { stdout: /Preview ready at/ }`). Do not change this text, nor send it to stderr.
      for (const url of [...local, ...network]) logger.success(`Preview ready at ${url}`);
    } catch (error: unknown) {
      logger.error(`Failed to start preview server: ${parseError(error)}`);
      process.exit(ExitCode.ERROR_UNKNOWN);
    }
  },
});
