/**
 * Stands in for the package manager: writes the packages in the `node_modules` of `process.cwd()`,
 * and lists them in its `package.json`.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { writePackage } from "./npm-registry.js";

/** The packages it can install, by name. A package that is not here has the version 1.0.0. */
export type Published = Record<string, { version: string; manifest?: Record<string, unknown> }>;

export async function fakeInstall(specs: string[], published: Published = {}): Promise<void> {
  const file = path.join(process.cwd(), "package.json");
  const manifest: { dependencies?: Record<string, string> } = JSON.parse(
    await fs.readFile(file, "utf8").catch(() => "{}"),
  );
  const { dependencies = {} } = manifest;
  for (const spec of specs) {
    const end = spec.indexOf("@", 1);
    const name = end === -1 ? spec : spec.slice(0, end);
    const { version, manifest: more } = published[spec] ?? published[name] ?? { version: "1.0.0" };
    await writePackage(path.join(process.cwd(), "node_modules", name), {
      name,
      version,
      manifest: { exports: { "./module": "./module.js" }, ...more },
      files: {},
    });
    dependencies[name] = `^${version}`;
  }
  await fs.writeFile(file, JSON.stringify({ dependencies }));
}
