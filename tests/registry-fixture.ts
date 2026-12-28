/**
 * Registry fixtures for the tests that read the registry through the real client.
 *
 * `useRegistry` writes a fresh cache file and points the client at it: the code under
 * test then takes the cache-hit path and no request leaves the process.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface FixtureEntry {
  name: string;
  displayName: string;
  description: string;
  npm: string;
  repo: string;
  category: string;
  type: "official" | "community";
  deprecated: boolean;
  compatibility: { gwen: string };
  provides?: string[];
  requires?: { plugins?: string[]; services?: string[]; optional?: string[] };
  version?: string;
}

export interface FixtureRegistry {
  version: string;
  generatedAt: string;
  presets?: { name: string; modules: string[]; template?: { npm: string; version: string } }[];
  modules: FixtureEntry[];
}

/** An entry named `@fixture/<name>`; `extra` overrides any field. */
export function entry(name: string, extra: Partial<FixtureEntry> = {}): FixtureEntry {
  return {
    name,
    displayName: name,
    description: `${name} fixture`,
    npm: `@fixture/${name}`,
    repo: `fixture/${name}`,
    category: "Other",
    type: "official",
    deprecated: false,
    compatibility: { gwen: "^1.0.0" },
    ...extra,
  };
}

/** Writes `registry` as a fresh cache and the gwen version cache; returns the temp dir to remove. */
export async function useRegistry(registry: Omit<FixtureRegistry, "version" | "generatedAt">) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-registry-fixture-"));
  const cache = {
    fetchedAt: Date.now(),
    data: { version: "1", generatedAt: "2026-12-02T00:00:00.000Z", ...registry },
  };
  await fs.writeFile(path.join(dir, "modules.json"), JSON.stringify(cache), "utf8");
  const versions = { "@gwenjs/core": { fetchedAt: Date.now(), version: "1.2.3" } };
  await fs.writeFile(path.join(dir, "npm-versions.json"), JSON.stringify(versions), "utf8");
  process.env["GWEN_REGISTRY_CACHE_PATH"] = path.join(dir, "modules.json");
  process.env["GWEN_REGISTRY_TTL_MS"] = "3600000";
  process.env["GWEN_NPM_VERSION_CACHE_PATH"] = path.join(dir, "npm-versions.json");
  return dir;
}

/** Undo `useRegistry` and remove its directory. */
export async function releaseRegistry(dir: string): Promise<void> {
  delete process.env["GWEN_REGISTRY_CACHE_PATH"];
  delete process.env["GWEN_REGISTRY_TTL_MS"];
  delete process.env["GWEN_NPM_VERSION_CACHE_PATH"];
  await fs.rm(dir, { recursive: true, force: true });
}
