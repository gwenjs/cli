/**
 * Global constants for CLI
 */

export const VERSION = "0.1.0";
export const PACKAGE_NAME = "@gwenjs/cli";

export const DEFAULT_PORT_DEV = 3000;
export const DEFAULT_PORT_PREVIEW = 4173;

export const GWEN_DIR = ".gwen";

/** The module that starts the game. `@gwenjs/vite` makes it. */
export const GWEN_ENTRY = "/@gwenjs/gwen-entry";
/** The entry script that Vite needs in the source HTML to emit the entry chunk. */
export const GWEN_ENTRY_TAG = `<script type="module" src="${GWEN_ENTRY}"></script>`;

/**
 * Content of `.gwen/index.html`, the page of a game that has no `index.html` of its own.
 *
 * The body fills the window: a renderer puts absolute layers in it, and they give it no height.
 * `100%` and not `100vh`, which is taller than the screen of a phone that shows its address bar.
 * The style is in the first cascade layer, so any rule of the game wins, even `*` or a later layer.
 */
export const GWEN_INDEX_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      @layer gwen {
        html,
        body {
          margin: 0;
          height: 100%;
        }
      }
    </style>
  </head>
  <body>
    ${GWEN_ENTRY_TAG}
  </body>
</html>
`;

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
