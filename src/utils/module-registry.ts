/**
 * GWEN module registry client.
 *
 * Fetches the list of available GWEN modules from the remote registry
 * (gwenjs/modules on GitHub) with a 1-hour disk cache. Falls back to a
 * bundled offline copy when the network is unavailable.
 *
 * @module module-registry
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isRecord, parseError } from "../core/types/guards.js";
import { registryText } from "../data/registry.js";
import { logger } from "./logger.js";

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * A module of the GWEN registry, with the fields that the commands read. `schema.json` of
 * `gwenjs/modules` has more of them. They are not in this type, because nothing checks them.
 */
export interface GwenModule {
  /** npm package name (used as `hint` in CLI prompts). */
  npm: string;
  /** Human-readable name (used as `label` in CLI prompts). */
  displayName: string;
  /** `official`: maintained by the GWEN core team. `community`, or a kind of a later list. */
  type: string;
  /** Deprecated modules are excluded from CLI prompts. */
  deprecated?: boolean;
  /** Service keys the plugin provides. Absent means none. */
  provides?: string[];
  /** What the plugin needs. `services` are hard requirements, `optional` ones may stay unmet. */
  requires?: { services?: string[]; optional?: string[] };
  /** npm range `gwen init` writes for this module. Absent: the GWEN version range. */
  version?: string;
}

/** An npm package whose `template/` folder is the project `gwen init` writes. */
export interface PresetTemplate {
  /** npm name. It need not be a registry entry. */
  npm: string;
  /** npm range. */
  version: string;
}

/** A named list of modules `gwen init` installs together, or a template. */
export interface GwenPreset {
  name: string;
  /** `npm` names of registry entries. With a template, the modules to add to it: may be empty. */
  modules: string[];
  /** The project to write instead of the starter game. */
  template?: PresetTemplate;
}

/** The registry as the commands read it: presets and the active modules. */
export interface GwenRegistry {
  presets: GwenPreset[];
  modules: GwenModule[];
}

/** Shape of the remote registry JSON. */
interface RegistryFile {
  presets?: GwenPreset[];
  modules: GwenModule[];
}

/** Disk cache wrapper stored at CACHE_PATH. */
interface CacheEntry {
  /** Unix timestamp (ms) when the registry was last fetched. */
  fetchedAt: number;
  /** Full registry payload. */
  data: RegistryFile;
}

// ─── Shape ────────────────────────────────────────────────────────────────────

const isText = (value: unknown): value is string => typeof value === "string";
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isAbsentOr = (value: unknown, is: (value: unknown) => boolean): boolean =>
  value === undefined || is(value);

/** Only the fields that the commands read: a later list can change the others. */
const isModule = (value: unknown): value is GwenModule =>
  isRecord(value) &&
  isText(value["npm"]) &&
  isText(value["displayName"]) &&
  isText(value["type"]) &&
  isAbsentOr(value["deprecated"], (deprecated) => typeof deprecated === "boolean") &&
  isAbsentOr(value["version"], isText) &&
  isAbsentOr(value["provides"], isTexts) &&
  isAbsentOr(
    value["requires"],
    (requires) =>
      isRecord(requires) &&
      isAbsentOr(requires["services"], isTexts) &&
      isAbsentOr(requires["optional"], isTexts),
  );

const isPreset = (value: unknown): value is GwenPreset =>
  isRecord(value) &&
  isText(value["name"]) &&
  isTexts(value["modules"]) &&
  isAbsentOr(
    value["template"],
    (template) => isRecord(template) && isText(template["npm"]) && isText(template["version"]),
  );

/** `value` is a list of modules. A server can answer with other JSON, such as `{ "message": … }`. */
const isRegistryFile = (value: unknown): value is RegistryFile =>
  isRecord(value) &&
  Array.isArray(value["modules"]) &&
  value["modules"].every(isModule) &&
  isAbsentOr(value["presets"], (presets) => Array.isArray(presets) && presets.every(isPreset));

const isCacheEntry = (value: unknown): value is CacheEntry =>
  isRecord(value) && typeof value["fetchedAt"] === "number" && isRegistryFile(value["data"]);

// ─── Constants ────────────────────────────────────────────────────────────────

const REGISTRY_URL = "https://raw.githubusercontent.com/gwenjs/modules/main/registry.json";

/** Timeout for remote fetch requests, in milliseconds. */
const TIMEOUT_MS = 3000;

// ─── Helpers (env-driven so tests can override without module reload issues) ──

/** Returns the disk cache path. Overridable via GWEN_REGISTRY_CACHE_PATH. */
function getCachePath(): string {
  return (
    process.env["GWEN_REGISTRY_CACHE_PATH"] ??
    path.join(os.homedir(), ".cache", "gwen", "modules.json")
  );
}

/** Returns the cache TTL in milliseconds. Overridable via GWEN_REGISTRY_TTL_MS. */
function getTtlMs(): number {
  const raw = process.env["GWEN_REGISTRY_TTL_MS"];
  return raw !== undefined ? Number(raw) : 60 * 60 * 1000;
}

// ─── Cache helpers ────────────────────────────────────────────────────────────

/**
 * Read the on-disk cache entry. Returns `null` if the file is absent, cannot be
 * parsed, or holds no list of modules: a former version kept any answer.
 */
async function readCache(): Promise<CacheEntry | null> {
  try {
    const raw = await fs.readFile(getCachePath(), "utf8");
    const kept: unknown = JSON.parse(raw);
    return isCacheEntry(kept) ? kept : null;
  } catch {
    return null;
  }
}

/**
 * Persist the registry data to disk under the cache path.
 * Creates parent directories as needed. A file that cannot be written stops
 * nothing: the answer is still good for this command.
 *
 * @param data - The full registry payload to cache.
 */
async function writeCache(data: RegistryFile): Promise<void> {
  const entry: CacheEntry = { fetchedAt: Date.now(), data };
  try {
    const p = getCachePath();
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, JSON.stringify(entry), "utf8");
  } catch (error) {
    logger.debug(`The module list is not kept: ${parseError(error)}`);
  }
}

/**
 * Returns `true` if the cache entry is younger than the configured TTL.
 *
 * @param entry - The cache entry to check.
 */
function isCacheFresh(entry: CacheEntry): boolean {
  return Date.now() - entry.fetchedAt < getTtlMs();
}

/**
 * Returns `true` if the cache is fresh but within the last 10 % of the TTL
 * window, meaning a background refresh should be triggered.
 *
 * @param entry - The cache entry to check.
 */
function isNearExpiry(entry: CacheEntry): boolean {
  const age = Date.now() - entry.fetchedAt;
  return age > getTtlMs() * 0.9;
}

// ─── Network ──────────────────────────────────────────────────────────────────

/**
 * Fetch the module registry from GitHub. Rejects on network error, timeout,
 * a non-2xx HTTP response, or an answer that is not a list of modules.
 */
async function fetchRegistry(): Promise<RegistryFile> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, TIMEOUT_MS);
  try {
    const res = await fetch(REGISTRY_URL, { signal: controller.signal });
    if (!res.ok) throw new Error(`Registry fetch failed: HTTP ${res.status}`);
    const answer: unknown = await res.json();
    if (!isRegistryFile(answer)) throw new Error("The answer is not a list of modules");
    return answer;
  } finally {
    clearTimeout(timer);
  }
}

/** The list that the package ships with. */
function shippedRegistry(): RegistryFile {
  const shipped: unknown = JSON.parse(registryText);
  if (!isRegistryFile(shipped)) throw new Error("The module list of @gwenjs/cli is not valid.");
  return shipped;
}

/**
 * Trigger a background re-fetch and cache write.
 * Failures are silently swallowed — this is a best-effort optimisation.
 */
function triggerBackgroundRefresh(): void {
  fetchRegistry()
    .then((data) => writeCache(data))
    .catch(() => {
      // intentionally silent
    });
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Return the list of available GWEN modules from the registry.
 *
 * Resolution order:
 * 1. Fresh disk cache (< TTL) — returned immediately, background refresh if
 *    within the last 10 % of the TTL window.
 * 2. Remote fetch (GitHub raw) — result written to cache.
 * 3. Bundled fallback (`src/data/registry.ts`, generated) — used when offline.
 *
 * Deprecated modules are always excluded from the returned list.
 *
 * @returns A promise that resolves to the presets and the filtered list of active modules.
 */
export async function getRegistry(): Promise<GwenRegistry> {
  const cache = await readCache();
  let registry: RegistryFile;

  if (cache && isCacheFresh(cache)) {
    registry = cache.data;
    if (isNearExpiry(cache)) {
      triggerBackgroundRefresh();
    }
  } else {
    try {
      registry = await fetchRegistry();
      await writeCache(registry);
    } catch {
      logger.warn("Could not reach the GWEN module registry. Using bundled offline list.");
      registry = shippedRegistry();
    }
  }

  return {
    presets: registry.presets ?? [],
    modules: registry.modules.filter((m) => !m.deprecated),
  };
}

/**
 * Return the list of active GWEN modules from the registry.
 *
 * @returns A promise that resolves to the modules of {@link getRegistry}.
 */
export async function getModules(): Promise<GwenModule[]> {
  return (await getRegistry()).modules;
}
