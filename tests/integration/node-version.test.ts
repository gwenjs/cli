/** What the cli says of the version of Node: `package.json`, the real command, and the docs. */

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runGwen } from "../run-gwen.js";

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const RANGE = "^22.18.0 || >=24.3.0";
let empty: string;

beforeEach(async () => {
  empty = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-node-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(empty, { recursive: true, force: true });
});

/** The processes to come take themselves for this version of Node. */
function useNode(version: string) {
  const code = `Object.defineProperty(process.versions, "node", { value: "${version}" });`;
  vi.stubEnv("NODE_OPTIONS", `--import=data:text/javascript,${encodeURIComponent(code)}`);
}

const NOT_IN = ["9.11.2", "20.19.0", "22.4.1", "22.17.0", "23.11.1", "24.0.0", "24.2.0"];
it.each(NOT_IN)("Node %s: refused", async (version) => {
  useNode(version);

  const { code, error } = await runGwen(empty, "doctor");

  expect(error).toContain(`gwen needs Node.js ${RANGE}, and this one is ${version}`);
  expect(error).toContain(`✗ Node.js version: v${version} — Node.js ${RANGE} is required`);
  expect(code).toBe(1);
});

it.each(["22.18.0", "22.100.0", "24.3.0", "25.0.0", "100.0.0"])(
  "Node %s: goes",
  async (version) => {
    useNode(version);

    const { out, error } = await runGwen(empty, "doctor");

    expect(out).toContain(`✓ Node.js version: v${version}`);
    expect(error).not.toContain("Node.js");
  },
);

it("the cli that is published says it too", { timeout: 60_000 }, async () => {
  const generated = path.join(ROOT, "tests/.generated");
  await fs.mkdir(generated, { recursive: true });
  const cli = await fs.mkdtemp(path.join(generated, "build-"));
  try {
    for (const file of ["bin.js", "package.json"]) {
      await fs.copyFile(path.join(ROOT, file), path.join(cli, file));
    }
    const tsc = path.join(ROOT, "node_modules/typescript/bin/tsc");
    await run(process.execPath, [tsc, "-p", ROOT, "--outDir", path.join(cli, "dist")]);
    const version = () => run(process.execPath, [path.join(cli, "bin.js"), "--version"]);

    const { stdout, stderr } = await version();
    expect(stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
    expect(stderr).not.toContain("gwen needs");
    useNode("22.17.0");
    expect((await version()).stderr).toContain(`gwen needs Node.js ${RANGE}`);
  } finally {
    await fs.rm(cli, { recursive: true, force: true });
  }
});

it("package.json gives the range", async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, "package.json"), "utf8"));

  expect(manifest.engines).toEqual({ node: RANGE });
});

it.each(["docs/commands/doctor.md", "docs/fr/commands/doctor.md"])(
  "%s gives the same versions",
  async (file) => {
    const text = await fs.readFile(path.join(ROOT, file), "utf8");

    const versions = [...text.matchAll(/≥ ([\d.]+)/g)].map(([, version]) => version);
    expect(versions).toEqual(["22.18.0", "24.3.0"]);
  },
);
