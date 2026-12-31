/** The cli as it is published: `bin.js` and the compiled `dist`, out of the sources. */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Compiles the cli in a new folder, which finds the packages of the workspace. Remove it at the end. */
export async function compileCli(): Promise<string> {
  const generated = path.join(ROOT, "tests/.generated");
  await fs.mkdir(generated, { recursive: true });
  const cli = await fs.mkdtemp(path.join(generated, "build-"));
  for (const file of ["bin.js", "package.json"]) {
    await fs.copyFile(path.join(ROOT, file), path.join(cli, file));
  }
  const tsc = path.join(ROOT, "node_modules/typescript/bin/tsc");
  await run(process.execPath, [tsc, "-p", ROOT, "--outDir", path.join(cli, "dist")]);
  return cli;
}
