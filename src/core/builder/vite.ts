/**
 * Vite build execution
 */

import type { Plugin } from "vite";
import { logger } from "../../utils/logger.js";
import type { BuildContext } from "./context.js";
import { guardOutDir } from "./out-dir.js";

/**
 * Run Vite build
 */
export async function runViteBuild(ctx: BuildContext): Promise<void> {
  if (!ctx.configPath) throw new Error("Config path not set");

  logger.info("Running Vite build...");

  const { buildViteConfig } = await import("../../vite-config-builder.js");
  const viteConfig = await buildViteConfig(ctx.projectDir, ctx.configPath, {
    mode: "production",
    ...(ctx.isOutDirAsked ? { outDir: ctx.outDir } : {}),
  });

  const { build: viteBuild, resolveConfig } = await import("vite");
  const guard = guardOutDir(ctx);
  // To read the config is enough to refuse a folder.
  if (ctx.dryRun) {
    const plugins = [viteConfig.plugins, guard];
    await resolveConfig({ ...viteConfig, plugins }, "build", "production", "production");
    return;
  }
  // Vite says it: a folder can hold the page of a past build.
  let isPageWritten = false;
  const watchPage: Plugin = {
    name: "gwen-cli:watch-page",
    writeBundle(_options, bundle) {
      isPageWritten ||= Object.keys(bundle).some((file) => file.endsWith(".html"));
    },
  };
  const result = await viteBuild({
    ...viteConfig,
    plugins: [viteConfig.plugins, guard, watchPage],
  });
  // `build.watch` of the game: Vite writes later, on each change, until Ctrl+C.
  if ("close" in result) return;

  if (!isPageWritten) {
    throw new Error(
      "Vite ended and wrote no page. Look for `build.write` and `build.rollupOptions.input` in the `vite` field of gwen.config.ts, and in its plugins.",
    );
  }
  logger.success("Vite build complete");
}
