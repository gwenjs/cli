/** What every command of `gwen` pays: the packages that the cli loads before it runs one. */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runGwen } from "../run-gwen.js";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-startup-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

it("gwen --version does not load the TypeScript compiler", { timeout: 60_000 }, async () => {
  // Node writes there the address of each script that it ran.
  const loaded = path.join(dir, "loaded");
  vi.stubEnv("NODE_V8_COVERAGE", loaded);

  const { code } = await runGwen(dir, "--version");

  expect(code).toBe(0);
  const files = await fs.readdir(loaded);
  const scripts = await Promise.all(
    files.map((file) => fs.readFile(path.join(loaded, file), "utf8")),
  );
  expect(scripts.join("")).toContain("/src/commands/add.ts");
  expect(scripts.join("")).not.toContain("/node_modules/ts-morph/");
});
