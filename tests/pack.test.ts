import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isRecord } from "../src/core/types/guards.js";

const root = join(import.meta.dirname, "..");

/** Environment of the child process without the GIT_* variables a git hook exports. */
function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  return env;
}

describe("npm pack", () => {
  it("prints only its JSON when another process holds .git/config and CI is set", () => {
    const manifest: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    if (!isRecord(manifest) || !isRecord(manifest.scripts)) throw new Error("no scripts to copy");
    const dir = mkdtempSync(join(tmpdir(), "gwen-cli-pack-"));
    try {
      // The conformance checks run two `npm pack` at once: both run `prepare`, which writes .git/config.
      execFileSync("git", ["init", "-q", dir], { env: cleanEnv({}) });
      writeFileSync(join(dir, ".git", "config.lock"), "");
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "pack-fixture", version: "0.0.0", scripts: manifest.scripts }),
      );
      cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
      mkdirSync(join(dir, ".husky"));
      symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
      const packed = spawnSync("npm", ["pack", "--json", "--dry-run"], {
        cwd: dir,
        encoding: "utf8",
        env: cleanEnv({ CI: "true" }),
      });
      expect(() => JSON.parse(packed.stdout)).not.toThrow();
      expect(packed.status).toBe(0);
      expect(JSON.parse(packed.stdout)).toMatchObject([{ name: "pack-fixture" }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
