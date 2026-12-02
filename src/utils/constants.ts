/**
 * Global constants for CLI
 */

export const VERSION = "0.1.0";
export const PACKAGE_NAME = "@gwenjs/cli";

export const DEFAULT_PORT_DEV = 3000;
export const DEFAULT_PORT_PREVIEW = 4173;

export const GWEN_DIR = ".gwen";

/** The entry script that Vite needs in the source HTML to emit the entry chunk. */
export const GWEN_ENTRY_TAG = '<script type="module" src="/@gwenjs/gwen-entry"></script>';

/** Content of `.gwen/index.html`, the Vite input of `gwen dev` and `gwen build`. */
export const GWEN_INDEX_HTML = `<!doctype html>\n<html>\n  <body>\n    ${GWEN_ENTRY_TAG}\n  </body>\n</html>\n`;
export const CONFIG_FILE_NAMES = ["gwen.config.ts", "engine.config.ts"] as const;

/**
 * Exit codes for CLI
 */
export enum ExitCode {
  SUCCESS = 0,
  ERROR_UNKNOWN = 1,
  ERROR_CONFIG = 2,
  ERROR_BUILD = 3,
  ERROR_VALIDATION = 4,
}
