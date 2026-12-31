/**
 * npm registry version client.
 *
 * Fetches the latest published version of an npm package with a 24-hour disk
 * cache. Returns `null` when the network is unavailable so callers can fall
 * back gracefully.
 *
 * @module npm-version
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isRecord, parseError } from "../core/types/guards.js";
import { logger } from "./logger.js";

// ─── Types ────────────────────────────────────────────────────────────────────

interface CacheEntry {
  fetchedAt: number;
  version: string;
}

/** By package. Each entry is checked when it is read. */
type CacheFile = Record<string, unknown>;

const isCacheEntry = (value: unknown): value is CacheEntry =>
  isRecord(value) && typeof value["fetchedAt"] === "number" && typeof value["version"] === "string";

// ─── Env-driven helpers (overridable in tests) ────────────────────────────────

function getCachePath(): string {
  return (
    process.env["GWEN_NPM_VERSION_CACHE_PATH"] ??
    path.join(os.homedir(), ".cache", "gwen", "npm-versions.json")
  );
}

function getTtlMs(): number {
  const raw = process.env["GWEN_NPM_VERSION_TTL_MS"];
  return raw !== undefined ? Number(raw) : 24 * 60 * 60 * 1000;
}

// ─── Cache helpers ────────────────────────────────────────────────────────────

async function readCache(): Promise<CacheFile> {
  try {
    const raw = await fs.readFile(getCachePath(), "utf8");
    const kept: unknown = JSON.parse(raw);
    return isRecord(kept) ? kept : {};
  } catch {
    return {};
  }
}

/** A file that cannot be written stops nothing: the answer is still good for this command. */
async function writeCache(cache: CacheFile): Promise<void> {
  try {
    const p = getCachePath();
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, JSON.stringify(cache), "utf8");
  } catch (error) {
    logger.debug(`The version is not kept: ${parseError(error)}`);
  }
}

function isFresh(entry: CacheEntry): boolean {
  return Date.now() - entry.fetchedAt < getTtlMs();
}

// ─── Network ──────────────────────────────────────────────────────────────────

async function fetchVersion(packageName: string): Promise<string> {
  const url = `https://registry.npmjs.org/${packageName}/latest`;
  const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`npm registry returned HTTP ${res.status}`);
  const answer: unknown = await res.json();
  if (!isRecord(answer) || typeof answer["version"] !== "string") {
    throw new Error("The answer of the npm registry has no version");
  }
  return answer["version"];
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Return the latest published version of an npm package.
 *
 * Resolution order:
 * 1. Fresh disk cache (< TTL) — returned immediately.
 * 2. npm registry fetch — result written to cache.
 * 3. Returns `null` on any network or HTTP failure, or on an answer with no version.
 *
 * @param packageName - The full npm package name (e.g. `"@gwenjs/core"`).
 * @returns The semver version string, or `null` if unavailable.
 */
export async function getLatestNpmVersion(packageName: string): Promise<string | null> {
  const cache = await readCache();
  const entry = cache[packageName];

  if (isCacheEntry(entry) && isFresh(entry)) {
    return entry.version;
  }

  try {
    const version = await fetchVersion(packageName);
    cache[packageName] = { fetchedAt: Date.now(), version };
    await writeCache(cache);
    return version;
  } catch {
    return null;
  }
}
