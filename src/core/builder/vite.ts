/**
 * Vite build execution
 */

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { join } from "pathe";
import type { Plugin } from "vite";
import { logger } from "../../utils/logger.js";
import type { BuildContext } from "./context.js";

/**
 * Run Vite build
 */
export async function runViteBuild(ctx: BuildContext): Promise<void> {
  if (ctx.dryRun) return;

  if (!ctx.configPath) throw new Error("Config path not set");

  logger.info("Running Vite build...");

  const { buildViteConfig } = await import("../../vite-config-builder.js");
  const viteConfig = await buildViteConfig(ctx.projectDir, ctx.configPath, {
    mode: "production",
    outDir: ctx.outDir,
  });

  const { build: viteBuild } = await import("vite");
  // Vite says it: the game can choose its own folder, and a folder can hold the page of a past build.
  const pageFolders = new Set<string>();
  const watchPage: Plugin = {
    name: "gwen-cli:page",
    writeBundle({ dir }, bundle) {
      if (dir && Object.keys(bundle).some((file) => file.endsWith(".html"))) pageFolders.add(dir);
    },
  };
  const result = await viteBuild({ ...viteConfig, plugins: [viteConfig.plugins, watchPage] });
  // `build.watch` of the game: Vite writes later, on each change, until Ctrl+C.
  if ("close" in result) return;

  if (pageFolders.size === 0) {
    throw new Error(
      "Vite ended and wrote no page. Look for `build.write` and `build.rollupOptions.input` in the `vite` field of gwen.config.ts, and in its plugins.",
    );
  }
  for (const folder of pageFolders) await moveBuiltHtml(folder);
  logger.success("Vite build complete");
}

/**
 * Move built HTML from .gwen/ to root
 */
async function moveBuiltHtml(outDir: string): Promise<void> {
  const builtHtml = join(outDir, ".gwen", "index.html");
  if (existsSync(builtHtml)) {
    await fs.rename(builtHtml, join(outDir, "index.html"));
    await fs.rm(join(outDir, ".gwen"), { recursive: true, force: true });
  }
}
