/**
 * Manifest generation
 */

import fs from "node:fs/promises";
import { join } from "pathe";
import { logger } from "../../utils/logger.js";
import { VERSION } from "../../utils/constants.js";
import type { ResolvedGwenConfig } from "@gwenjs/app/resolve";
import type { BuildContext } from "./context.js";

/** The file that each build writes in its folder: it tells such a folder from the ones of the author. */
export const MANIFEST = "gwen-manifest.json";

interface Manifest {
  version: string;
  builtAt: string;
  engine: ResolvedGwenConfig["engine"];
  plugins: Array<{
    name: string;
    type: "wasm" | "js";
  }>;
}

/**
 * Generate and write build manifest
 */
export async function generateManifest(ctx: BuildContext): Promise<void> {
  if (!ctx.config) throw new Error("Config not loaded");

  await fs.mkdir(ctx.outDir, { recursive: true });

  const manifest: Manifest = {
    version: VERSION,
    builtAt: new Date().toISOString(),
    engine: ctx.config.engine,
    plugins: [
      { name: "gwen_core", type: "wasm" },
      ...(ctx.config.plugins ?? []).map((plugin) => ({
        name: plugin.name ?? plugin.export ?? plugin.src,
        type: "js" as const,
      })),
    ],
  };

  const manifestPath = join(ctx.outDir, MANIFEST);
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
  logger.debug(`Manifest written → ${manifestPath}`);
}
