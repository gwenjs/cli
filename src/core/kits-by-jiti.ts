/**
 * Node does not read all that a kit linked from its sources can be: a `./x.js` that is a `./x.ts`, an
 * import with no extension, an enum. jiti does. `gwen` imports most kits by jiti, but not all: c12
 * imports the config by Node first, `@gwenjs/vite` imports the kits by Node, and a kit in `.js` imports
 * by Node the kits that it brings.
 */

import module from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const JITI = import.meta.resolve("jiti");
const VITE = new URL(".", import.meta.resolve("@gwenjs/vite")).href;
// Not a `.js`: jiti imports it by Node, so it would come back here, and never end.
const CONFIG = /[\\/]gwen\.config\.[mc]?ts$/;

/** An address whose default export is what jiti gives for `file`: its default export, or all of it. */
function byJiti(file: string, options: { readonly default?: true } = {}) {
  const code = `import { createJiti } from ${JSON.stringify(JITI)};
const jiti = createJiti(${JSON.stringify(file)}, { fsCache: false });
export default await jiti.import(${JSON.stringify(file)}, ${JSON.stringify(options)});`;
  const url = `data:text/javascript,${encodeURIComponent(code)}`;
  return { url, format: "module", shortCircuit: true };
}

/**
 * All other imports stay as Node does them: a hook is for the whole process, so for the Vite plugins of
 * the game too. One limit: Node does not tell `import.meta.resolve("<package>/module")` from an import,
 * so it gives the address of `byJiti` for a `.ts`. A Node out of `engines` can have no `registerHooks`.
 */
export function readKitsByJiti(): void {
  module.registerHooks?.({
    resolve(specifier, context, next) {
      const { parentURL, importAttributes } = context;
      // `require()` gives no attributes.
      if (importAttributes === undefined) return next(specifier, context);
      // As c12 does. All of the file: `@gwenjs/app` says when a config has no default export.
      if (path.isAbsolute(specifier) && CONFIG.test(specifier)) return byJiti(specifier);
      if (specifier.startsWith("file:") && parentURL?.startsWith(VITE))
        return byJiti(fileURLToPath(specifier), { default: true });
      const found = next(specifier, context);
      const isKitInTs = specifier.endsWith("/module") && /^file:.*\.[mc]?ts$/.test(found.url);
      return isKitInTs ? byJiti(fileURLToPath(found.url), { default: true }) : found;
    },
  });
}
