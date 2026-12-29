/**
 * The registry of the stack harness (gwenjs/gwen `scripts/stack`), from the `.npmrc` it writes: the
 * CI runs the tests in it. `pnpm test` hides `npm_config_@gwenjs:registry` from its script, so npm
 * is asked.
 */

import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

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

/** Publishes the package of the folder `source` in the registry of the stack, and there only. */
export async function publishToStack(source: string): Promise<void> {
  const user = { name: `cli-tests-${Date.now()}`, password: "fixture-password" };
  const response = await fetch(`${stack}-/user/org.couchdb.user:${user.name}`, {
    method: "PUT",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ ...user, email: "fixture@example.com" }),
  });
  const body: unknown = await response.json();
  if (typeof body !== "object" || body === null || !("token" in body)) {
    throw new Error(`the stack registry gave no token: ${response.status}`);
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-publish-"));
  try {
    const userconfig = path.join(dir, ".npmrc");
    const auth = `${stack.replace("http:", "")}:_authToken=${String(body.token)}`;
    await fs.writeFile(userconfig, `${auth}\n@gwenjs:registry=${stack}\n`);
    await promisify(execFile)(
      "npm",
      ["publish", "--ignore-scripts", "--registry", stack, "--userconfig", userconfig],
      { cwd: source },
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
