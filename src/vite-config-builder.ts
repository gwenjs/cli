/**
 * @gwenjs/cli — vite-config-builder
 *
 * Generates a complete Vite InlineConfig from gwen.config.ts.
 * This is the core of Vite abstraction: the user never sees vite.config.ts.
 *
 * Used by `gwen dev` and `gwen build`.
 */

import { existsSync } from "node:fs";
import * as path from "node:path";
import type { InlineConfig, PluginOption } from "vite";
import { GWEN_ENTRY, GWEN_ENTRY_TAG, VERSION } from "./utils/constants.js";
import { logger } from "./utils/logger.js";

export interface ViteConfigOptions {
  mode: "development" | "production";
  port?: number;
  open?: boolean;
  outDir?: string;
  debug?: boolean;
}

export async function buildViteConfig(
  projectDir: string,
  _configPath: string,
  options: ViteConfigOptions,
): Promise<InlineConfig> {
  // Look for the gwen vite-plugin in node_modules or the monorepo
  const gwenPlugin = await loadGwenVitePlugin(projectDir);

  if (!gwenPlugin) {
    logger.warn(
      "[gwen-cli] Could not find @gwenjs/vite. Virtual modules and WASM serving may not work.",
    );
  }

  // The page of the author wins, as in the dev server of `@gwenjs/vite`.
  const ownPage = path.join(projectDir, "index.html");
  const page = existsSync(ownPage) ? ownPage : path.join(projectDir, ".gwen", "index.html");

  const config: InlineConfig = {
    root: projectDir,
    configFile: false, // Passing the config inline — no vite.config.ts
    mode: options.mode,

    define: {
      __GWEN_VERSION__: JSON.stringify(VERSION),
      __GWEN_DEV__: String(options.mode === "development"),
    },

    plugins: [
      ...(gwenPlugin
        ? [
            gwenPlugin({
              watch: options.mode === "development",
              wasmMode: options.mode === "development" ? "debug" : "release",
              // gwen-vite internal logs are shown only in CLI debug mode.
              verbose: options.debug === true,
            }),
          ]
        : []),
      addEntryTag(),
      stripEntryTag(),
    ],

    resolve: {},

    server: {
      port: options.port ?? 3000,
      open: options.open ?? false,
    },

    preview: {
      port: options.port ?? 4173,
    },

    build: {
      target: "esnext",
      outDir: options.outDir ?? path.join(projectDir, "dist"),
      emptyOutDir: true,
      rollupOptions: {
        input: {
          index: page,
        },
      },
    },

    optimizeDeps: {
      entries: ["/@gwenjs/gwen-entry"],
    },

    assetsInclude: ["**/*.wasm"],
  };

  return config;
}

const COMMENT = /<!--[\s\S]*?-->/g;
const ENTRY_SCRIPT = new RegExp(`<script\\b[^>]*\\ssrc\\s*=\\s*["']?${GWEN_ENTRY}\\b`, "i");

/**
 * The page of the author may have no entry script: add it, before Vite reads the scripts of the page.
 * `@gwenjs/vite` adds one too, but after that: too late for the build, and for a `base` in dev.
 */
function addEntryTag(): PluginOption {
  return {
    name: "gwen-cli:add-entry-tag",
    transformIndexHtml: {
      order: "pre",
      handler: (html: string) => {
        // Same length, so a place in `markup` is the same place in `html`.
        const markup = html.replace(COMMENT, (comment) => " ".repeat(comment.length));
        if (ENTRY_SCRIPT.test(markup)) return html;
        const end = [...markup.matchAll(/<\/body\b/gi)].at(-1)?.index ?? html.length;
        return html.slice(0, end) + GWEN_ENTRY_TAG + html.slice(end);
      },
    },
  };
}

/**
 * The source HTML carries the entry script so that Vite emits the entry chunk, and injects the
 * chunk in <head>. The source tag stays behind in the output and would 404: drop it.
 */
function stripEntryTag(): PluginOption {
  return {
    name: "gwen-cli:strip-entry-tag",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (html: string) => html.replace(GWEN_ENTRY_TAG, ""),
    },
  };
}

// ── Dynamic loading of the gwen vite-plugin ───────────────────────────────────

interface GwenVitePluginOptions {
  watch: boolean;
  wasmMode: "debug" | "release";
  verbose: boolean;
}

type GwenVitePluginFactory = (options: GwenVitePluginOptions) => PluginOption;

interface GwenViteModule {
  gwen?: GwenVitePluginFactory;
  default?: GwenVitePluginFactory | { gwen?: GwenVitePluginFactory };
}

async function loadGwenVitePlugin(_projectDir: string): Promise<GwenVitePluginFactory | null> {
  // Try to load from @gwenjs/vite using standard resolution
  try {
    // In Node.js ESM, dynamic import() uses standard resolution logic.
    // It will look into node_modules of the project, or follow pnpm workspace links.
    const mod = (await import("@gwenjs/vite")) as GwenViteModule;

    let gwenPlugin: GwenVitePluginFactory | null = null;

    if (typeof mod.gwen === "function") {
      gwenPlugin = mod.gwen;
    } else if (typeof mod.default === "function") {
      gwenPlugin = mod.default;
    } else if (
      mod.default &&
      typeof mod.default === "object" &&
      "gwen" in mod.default &&
      typeof mod.default.gwen === "function"
    ) {
      gwenPlugin = mod.default.gwen;
    }

    if (gwenPlugin && typeof gwenPlugin === "function") {
      return gwenPlugin;
    }
  } catch {
    // If not found, it might be that the package is not installed or linked yet.
  }

  return null;
}

// ── Monorepo / node_modules aliases ──────────────────────────────────────────
