/**
 * The bundled fallback registry is a byte copy of `registry.json` of `gwenjs/modules` at a
 * pinned commit, written by `scripts/sync-registry.mjs`.
 *
 * The script runs for real against a loopback server that serves the fixture bytes.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const exec = promisify(execFile);

/** Runs the script; never throws, so a failure is an assertion on `code` and not an exception. */
async function run(args: string[]): Promise<{ code: number; stderr: string }> {
  return exec("node", args).then(
    () => ({ code: 0, stderr: "" }),
    (e: { code?: number; stderr?: string }) => ({ code: e.code ?? -1, stderr: e.stderr ?? "" }),
  );
}
const root = path.join(import.meta.dirname, "..", "..");
const script = path.join(root, "scripts", "sync-registry.mjs");
const SHA = "0123456789abcdef0123456789abcdef01234567";

/** Odd on purpose: CRLF, a tab and no final newline, so a re-serialising copy would differ. */
const FIXTURE = Buffer.from('{\r\n\t"version": "1",  "modules": []\r\n}', "utf8");

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

async function readOrEmpty(file: string): Promise<Buffer> {
  return fs.readFile(file).catch(() => Buffer.alloc(0));
}

let server: Server;
let base: string;
let dir: string;
let requested: string[];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-sync-"));
  requested = [];
  server = createServer((req, res) => {
    requested.push(req.url ?? "");
    res.end(FIXTURE);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(dir, { recursive: true, force: true });
});

/** The string `registryText` of a generated registry.ts, read without importing the file. */
async function generatedText(file: string): Promise<Buffer> {
  const source = await fs.readFile(file, "utf8").catch(() => "");
  const literal = /registryText = (".*");/.exec(source)?.[1];
  return Buffer.from(literal ? (JSON.parse(literal) as string) : "", "utf8");
}

describe("sync-registry", () => {
  it("bundled fallback equals the pinned registry.json", async () => {
    const bundled = await import("../../src/data/registry.js").catch(() => ({
      registryPin: { sha: "", sha256: "" },
      registryText: "",
    }));
    expect(bundled.registryPin.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(sha256(Buffer.from(bundled.registryText, "utf8"))).toBe(bundled.registryPin.sha256);
    expect(bundled.registryText.endsWith("\n")).toBe(true);
  });

  it("sync-registry writes the fetched bytes unchanged and records the sha", async () => {
    const ran = await run([script, SHA, "--base", base, "--dir", dir]);
    expect(ran.code, ran.stderr).toBe(0);
    const file = path.join(dir, "src", "data", "registry.ts");
    expect((await generatedText(file)).equals(FIXTURE)).toBe(true);
    const source = await fs.readFile(file, "utf8").catch(() => "");
    expect(source).toContain(`sha: "${SHA}"`);
    expect(source).toContain(`sha256: "${sha256(FIXTURE)}"`);
    expect(requested).toEqual([`/gwenjs/modules/${SHA}/registry.json`]);
  });

  it("sync-registry --check fails when the bundled copy differs from the pinned bytes", async () => {
    const ran = await run([script, SHA, "--base", base, "--dir", dir]);
    expect(ran.code, ran.stderr).toBe(0);
    const file = path.join(dir, "src", "data", "registry.ts");
    const source = await fs.readFile(file, "utf8");
    await fs.writeFile(file, source.replace(/registryText = ".*";/, 'registryText = "{}\\n";'));
    const failed = await run([script, "--check", "--base", base, "--dir", dir]);
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain("differs");
  });

  it("sync-registry --check passes on an untouched copy", async () => {
    const ran = await run([script, SHA, "--base", base, "--dir", dir]);
    expect(ran.code, ran.stderr).toBe(0);
    const checked = await run([script, "--check", "--base", base, "--dir", dir]);
    expect(checked.code, checked.stderr).toBe(0);
  });

  it("sync-registry refuses a ref that is not a full commit sha", async () => {
    const failed = await run([script, "main", "--base", base, "--dir", dir]);
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain("full 40-character commit sha");
    expect(requested).toEqual([]);
  });
});
