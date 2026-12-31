/** What every command of `gwen` pays: the packages that the cli loads before it runs one. */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runGwen } from "../run-gwen.js";

const run = promisify(execFile);
const SOURCES = fileURLToPath(new URL("../../bin.js", import.meta.url));

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-startup-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

/** The address of each script that Node ran in the command. */
async function loadedBy(start: () => Promise<unknown>): Promise<string[]> {
  const loaded = path.join(dir, "loaded");
  vi.stubEnv("NODE_V8_COVERAGE", loaded);
  await start();
  const files = await fs.readdir(loaded);
  const runs = await Promise.all(
    files.map(async (file): Promise<{ result: { url: string }[] }> =>
      JSON.parse(await fs.readFile(path.join(loaded, file), "utf8")),
    ),
  );
  return runs.flatMap(({ result }) => result.map(({ url }) => url));
}

/** The commands of gwen, and the packages that a start must not load. */
const seen = (scripts: string[]) => ({
  compiled: scripts.some((url) => url.endsWith("/dist/commands/add.js")),
  sources: scripts.some((url) => url.endsWith("/src/commands/add.ts")),
  compiler: scripts.some((url) => url.includes("/node_modules/ts-morph/")),
});

it("gwen --version is compiled, and does not load the TypeScript compiler", async () => {
  const scripts = await loadedBy(() => runGwen(dir, "--version"));

  expect(seen(scripts)).toEqual({ compiled: true, sources: false, compiler: false });
});

// The way of `pnpm dev`. The other tests start the compiled cli.
it("gwen --version runs from the sources, as pnpm dev does", { timeout: 60_000 }, async () => {
  vi.stubEnv("GWEN_CLI_FORCE_JITI", "1");

  const scripts = await loadedBy(() => run(process.execPath, [SOURCES, "--version"]));

  expect(seen(scripts)).toEqual({ compiled: false, sources: true, compiler: false });
});
