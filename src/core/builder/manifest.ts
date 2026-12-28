/**
 * Manifest generation
 */

import fs from "node:fs/promises";
import { join } from "pathe";
import { logger } from "../../utils/logger.js";
import { VERSION } from "../../utils/constants.js";
import type { ResolvedGwenConfig } from "@gwenjs/app/resolve";
import type { BuildContext } from "./context.js";

interface ManifestPluginInput {
  name: string;
  packageName?: string;
  symbolName?: string;
  type?: "wasm" | "js";
  wasm?: unknown;
}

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
      ...(ctx.config.plugins ?? []).map((plugin) => {
        const p = plugin as ManifestPluginInput;
        const isLegacy = "packageName" in p;
        const name = isLegacy ? (p.symbolName ?? p.name) : p.name;
        const declared = isLegacy ? p.type : undefined;
        return { name, type: declared ?? (p.wasm ? "wasm" : "js") };
      }),
    ],
  };

  const manifestPath = join(ctx.outDir, "gwen-manifest.json");
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
  logger.debug(`Manifest written → ${manifestPath}`);
}
