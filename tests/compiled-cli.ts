/** The cli as it is published: `bin.js` and the compiled `dist`, out of the sources. */

import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** The `bin.js` of the compiled cli. */
    gwenBin: string;
  }
}

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = path.join(ROOT, "src");
const TSC = path.join(ROOT, "node_modules/typescript/bin/tsc");

/** Compiles the sources in `cli`. No test runs on sources that do not compile. */
async function compile(cli: string): Promise<void> {
  const dist = path.join(cli, "dist");
  const removeDist = () => fs.rm(dist, { recursive: true, force: true });
  await removeDist();
  await run(process.execPath, [TSC, "-p", ROOT, "--outDir", dist]).catch(async (cause) => {
    await removeDist(); // `tsc` writes its files even with an error of type.
    throw new Error(`The cli does not compile:\n${cause.stdout}`, { cause });
  });
}

/** When a source changed last. */
async function lastChange(): Promise<number> {
  const files = await fs.readdir(SRC, { recursive: true });
  const dates = files.map((file) =>
    // A file that is just removed, or the lock of an editor, which links to no file.
    fs.stat(path.join(SRC, file)).then(
      ({ mtimeMs }) => mtimeMs,
      () => 0,
    ),
  );
  return Math.max(...(await Promise.all(dates)));
}

/**
 * `vitest --watch`: the tests that run again start the sources of now. With an error of `tsc`, there
 * is no command to start, and each of them is red.
 */
async function compileAgain(cli: string): Promise<void> {
  let compiled: number;
  let error: string | undefined;
  do {
    // Vitest does not see a file that is saved again before the new run starts.
    compiled = await lastChange();
    error = await compile(cli).then(
      () => undefined,
      (cause: Error) => cause.message,
    );
  } while ((await lastChange()) !== compiled);
  if (error !== undefined) console.error(error);
}

/**
 * Once before all the tests, in a folder of this run only, which finds the packages of the
 * workspace. Never the `dist` of the repository, which can be old.
 */
export async function setup(project: TestProject): Promise<void> {
  delete process.env.GWEN_CLI_FORCE_JITI; // Of the shell: `bin.js` would look for the sources.
  const generated = path.join(ROOT, "tests/.generated");
  await fs.mkdir(generated, { recursive: true });
  const cli = await fs.mkdtemp(path.join(generated, "build-"));
  // Not a teardown: Vitest has none for a run that Ctrl+C stops.
  process.once("exit", () => rmSync(cli, { recursive: true, force: true }));
  for (const file of ["bin.js", "package.json"]) {
    await fs.copyFile(path.join(ROOT, file), path.join(cli, file));
  }
  project.provide("gwenBin", path.join(cli, "bin.js"));
  project.onTestsRerun(() => compileAgain(cli));
  // Last: `vitest --watch` stays there after an error, and the next run needs the two lines above.
  await compile(cli);
}
