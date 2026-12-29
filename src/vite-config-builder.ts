/**
 * @gwenjs/cli — vite-config-builder
 *
 * Generates a complete Vite InlineConfig from gwen.config.ts.
 * This is the core of Vite abstraction: the user never sees vite.config.ts.
 *
 * Used by `gwen dev`, `gwen build` and `gwen preview`.
 */

import { existsSync } from "node:fs";
import * as path from "node:path";
import type { InlineConfig, Plugin, PluginOption } from "vite";
import {
  DEFAULT_PORT_DEV,
  DEFAULT_PORT_PREVIEW,
  GWEN_ENTRY,
  GWEN_ENTRY_TAG,
  GWEN_INDEX_HTML,
  VERSION,
} from "./utils/constants.js";
import { logger } from "./utils/logger.js";

export interface ViteConfigOptions {
  mode: "development" | "production";
  /** From the command line: it wins over the config of the game. Leave it out to keep the one of the game. */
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
              // `build({ projectDir })` can run from another folder than the one of the game.
              root: projectDir,
              watch: options.mode === "development",
              wasmMode: options.mode === "development" ? "debug" : "release",
              // gwen-vite internal logs are shown only in CLI debug mode.
              verbose: options.debug === true,
            }),
          ]
        : []),
      addEntryTag(),
      stripEntryTag(),
      fromCommandLine(options),
    ],

    resolve: {},

    server: {
      port: DEFAULT_PORT_DEV,
    },

    preview: {
      port: DEFAULT_PORT_PREVIEW,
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

/**
 * `@gwenjs/vite` gives the config of the game from a plugin, and Vite lets a plugin win over the
 * inline config. This one is the last, and what the command line does not say stays `undefined`: Vite then
 * keeps the value of the game.
 */
function fromCommandLine({ port, open }: ViteConfigOptions): Plugin {
  return {
    name: "gwen-cli:command-line",
    enforce: "post",
    config: {
      order: "post",
      handler: ({ server }) => {
        // The game can name the page to open: `--open` opens that one.
        const page = open === true && typeof server?.open === "string" ? server.open : open;
        return { server: { port, open: page }, preview: { port } };
      },
    },
  };
}

/** Names the entry in a built page, see `addEntryTag`. */
const ENTRY_MARK = `<!--${GWEN_ENTRY}-->`;

/**
 * The page of the author needs no entry script: add it, before Vite reads the scripts of the page. A
 * page that has it starts once too: a browser runs a module once. The tag goes at the very end,
 * where the browser still runs it: any place before can be in a comment or a script of the author.
 *
 * `@gwenjs/vite` adds its own tag to a page that does not name the entry, before the first `</body>`
 * of the text, even in a script. A build takes the source tag out of the page: the mark names it.
 */
function addEntryTag(): PluginOption {
  return {
    name: "gwen-cli:add-entry-tag",
    transformIndexHtml: {
      order: "pre",
      handler: (html, { server }) =>
        html === GWEN_INDEX_HTML ? html : html + GWEN_ENTRY_TAG + (server ? "" : ENTRY_MARK),
    },
  };
}

/**
 * Drops what is left of the entry in a built page: the mark in the page of the author, or the tag
 * that `@gwenjs/vite` adds to the page of GWEN, which would 404.
 */
function stripEntryTag(): PluginOption {
  return {
    name: "gwen-cli:strip-entry-tag",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (html: string) =>
        html.replace(html.includes(ENTRY_MARK) ? ENTRY_MARK : GWEN_ENTRY_TAG, ""),
    },
  };
}

// ── Dynamic loading of the gwen vite-plugin ───────────────────────────────────

interface GwenVitePluginOptions {
  root: string;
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
