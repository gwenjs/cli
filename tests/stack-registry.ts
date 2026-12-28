/**
 * The registry of the stack harness (gwenjs/gwen `scripts/stack`), from the `.npmrc` it writes: the
 * CI runs the tests in it. `pnpm test` hides `npm_config_@gwenjs:registry` from its script, so npm
 * is asked.
 */

import { execFileSync } from "node:child_process";

/** The address of the registry of the `@gwenjs` scope. */
export const stack = execFileSync("npm", ["config", "get", "@gwenjs:registry"], {
  encoding: "utf8",
}).trim();

/** On a machine, the `.npmrc` can outlive the harness. In the CI, a registry that is down must fail. */
export const inStack =
  stack.startsWith("http://127.0.0.1:") &&
  (process.env["CI"] !== undefined ||
    (await fetch(`${stack}-/ping`).then(
      (response) => response.ok,
      () => false,
    )));
