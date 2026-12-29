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
import type { Plugin } from "vite";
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
      description: "Preview server port",
      default: String(DEFAULT_PORT_PREVIEW),
    },
  },
  async run({ args }) {
    setLogLevel({ verbose: args.verbose as boolean, debug: args.debug as boolean });

    // Validate port with lightweight runtime checks
    let port: number;
    try {
      port = parsePort(args.port);
    } catch (error: unknown) {
      logger.error("Invalid port:", parseError(error));
      process.exit(ExitCode.ERROR_VALIDATION);
    }

    logger.info(`Starting preview server on port ${port}...`);

    try {
      const { preview } = await import("vite");
      const { buildViteConfig } = await import("../vite-config-builder.js");
      // The config of the build: it holds the `base` that the built page is made for.
      const projectDir = process.cwd();
      const { configPath } = await loadGwenConfig(projectDir);
      const config = await buildViteConfig(projectDir, configPath, { mode: "production", port });
      // Last, or a `vite.preview.port` of the game would win over `--port`.
      const askedPort: Plugin = {
        name: "gwen-cli:preview-port",
        enforce: "post",
        config: () => ({ preview: { port } }),
      };
      const server = await preview({ ...config, plugins: [config.plugins, askedPort] });

      // Vite gives no local address when the game sets a host of the network.
      const { local = [], network = [] } = server.resolvedUrls ?? {};
      for (const url of [...local, ...network]) logger.success(`Preview ready at ${url}`);
    } catch (error: unknown) {
      logger.error(`Failed to start preview server: ${parseError(error)}`);
      process.exit(ExitCode.ERROR_UNKNOWN);
    }
  },
});
