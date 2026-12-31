/**
 * Tests for `src/utils/module-registry.ts`
 *
 * Strategy:
 *   - Stub global `fetch` with `vi.stubGlobal` to control network responses.
 *   - Use a real temp directory for the disk cache (set via GWEN_REGISTRY_CACHE_PATH).
 *   - Set GWEN_REGISTRY_TTL_MS to control expiry without sleeping.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeRegistryPayload(overrides: Record<string, unknown> = {}) {
  return {
    version: "1",
    generatedAt: new Date().toISOString(),
    modules: [
      {
        name: "physics2d",
        displayName: "Physics 2D",
        description: "Rapier-based 2D physics engine",
        npm: "@gwenjs/physics2d",
        repo: "gwenjs/physics2d",
        website: "",
        category: "Physics",
        type: "official",
        deprecated: false,
        compatibility: { gwen: ">=0.1.0" },
      },
      {
        name: "legacy-module",
        displayName: "Legacy",
        description: "Old module",
        npm: "@gwenjs/legacy",
        repo: "gwenjs/legacy",
        website: "",
        category: "Other",
        type: "official",
        deprecated: true,
        compatibility: { gwen: ">=0.1.0" },
      },
    ],
    ...overrides,
  };
}

function makeFetchStub(payload: unknown, ok = true, status = 200) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: vi.fn().mockResolvedValue(payload),
  });
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let tempDir: string;
let cachePath: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-registry-test-"));
  cachePath = path.join(tempDir, "modules.json");
  process.env["GWEN_REGISTRY_CACHE_PATH"] = cachePath;
  process.env["GWEN_REGISTRY_TTL_MS"] = "3600000"; // 1 hour default
});

afterEach(async () => {
  delete process.env["GWEN_REGISTRY_CACHE_PATH"];
  delete process.env["GWEN_REGISTRY_TTL_MS"];
  await fs.rm(tempDir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("getModules — cache miss (no cache file)", () => {
  it("fetches from remote and returns non-deprecated modules", async () => {
    const payload = makeRegistryPayload();
    vi.stubGlobal("fetch", makeFetchStub(payload));

    const { getModules } = await import("../../src/utils/module-registry.js");
    const modules = await getModules();

    expect(fetch).toHaveBeenCalledWith(
      "https://raw.githubusercontent.com/gwenjs/modules/main/registry.json",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(modules).toHaveLength(1);
    expect(modules[0]!.npm).toBe("@gwenjs/physics2d");
  });

  it("writes the fetched registry to the cache file", async () => {
    const payload = makeRegistryPayload();
    vi.stubGlobal("fetch", makeFetchStub(payload));

    const { getModules } = await import("../../src/utils/module-registry.js");
    await getModules();

    const raw = await fs.readFile(cachePath, "utf8");
    const cached = JSON.parse(raw) as { fetchedAt: number; data: unknown };
    expect(cached.fetchedAt).toBeTypeOf("number");
    expect(cached.data).toMatchObject({ version: "1" });
  });
});

describe("getModules — cache hit (fresh cache)", () => {
  it("returns cached modules without calling fetch", async () => {
    const payload = makeRegistryPayload();
    const cacheEntry = { fetchedAt: Date.now(), data: payload };
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(cachePath, JSON.stringify(cacheEntry), "utf8");

    vi.stubGlobal("fetch", makeFetchStub(payload));

    const { getModules } = await import("../../src/utils/module-registry.js");
    await getModules();

    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns only non-deprecated modules from cache", async () => {
    const payload = makeRegistryPayload();
    const cacheEntry = { fetchedAt: Date.now(), data: payload };
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(cachePath, JSON.stringify(cacheEntry), "utf8");

    vi.stubGlobal("fetch", makeFetchStub(payload));

    const { getModules } = await import("../../src/utils/module-registry.js");
    const modules = await getModules();

    expect(modules.every((m) => !m.deprecated)).toBe(true);
    expect(modules.some((m) => m.npm === "@gwenjs/legacy")).toBe(false);
  });
});

describe("getModules — cache expired", () => {
  it("re-fetches when cache is older than TTL", async () => {
    process.env["GWEN_REGISTRY_TTL_MS"] = "1000"; // 1 second TTL
    const payload = makeRegistryPayload();
    const expired = { fetchedAt: Date.now() - 5000, data: payload }; // 5s ago
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(cachePath, JSON.stringify(expired), "utf8");

    vi.stubGlobal("fetch", makeFetchStub(payload));

    const { getModules } = await import("../../src/utils/module-registry.js");
    await getModules();

    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("getModules — fetch failure", () => {
  it("returns fallback modules when fetch throws", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));

    const { getModules } = await import("../../src/utils/module-registry.js");
    const modules = await getModules();

    // Fallback has 5 non-deprecated official modules
    expect(modules.length).toBeGreaterThan(0);
    expect(modules.every((m) => !m.deprecated)).toBe(true);
  });

  it("getModules falls back to the pinned registry entries when the network is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));

    const { getModules } = await import("../../src/utils/module-registry.js");
    const modules = await getModules();

    const input = modules.find((m) => m.npm === "@gwenjs/input");
    expect(input?.provides ?? []).toContain("input");
    expect(modules.find((m) => m.npm === "@gwenjs/physics2d")).toMatchObject({
      repo: "gwenjs/gwen",
    });
  });

  it("returns fallback modules when fetch returns non-ok HTTP status", async () => {
    vi.stubGlobal("fetch", makeFetchStub(null, false, 404));

    const { getModules } = await import("../../src/utils/module-registry.js");
    const modules = await getModules();

    expect(modules.length).toBeGreaterThan(0);
  });
});

describe("getModules — near-expiry background refresh", () => {
  it("triggers background refresh when cache age exceeds 90% of TTL", async () => {
    const ttl = 10_000; // 10 seconds
    process.env["GWEN_REGISTRY_TTL_MS"] = String(ttl);
    const payload = makeRegistryPayload();
    // Cache is 95% of the way through the TTL window (fresh but near expiry)
    const nearExpiry = { fetchedAt: Date.now() - ttl * 0.95, data: payload };
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(cachePath, JSON.stringify(nearExpiry), "utf8");

    const fetchMock = makeFetchStub(payload);
    vi.stubGlobal("fetch", fetchMock);

    const { getModules } = await import("../../src/utils/module-registry.js");
    await getModules();

    // Background fetch is async fire-and-forget; flush microtasks/promises
    await new Promise((r) => setTimeout(r, 50));

    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not trigger background refresh for a fresh cache well within TTL", async () => {
    const ttl = 10_000;
    process.env["GWEN_REGISTRY_TTL_MS"] = String(ttl);
    const payload = makeRegistryPayload();
    // Cache is only 10% of the way through — not near expiry
    const fresh = { fetchedAt: Date.now() - ttl * 0.1, data: payload };
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(cachePath, JSON.stringify(fresh), "utf8");

    const fetchMock = makeFetchStub(payload);
    vi.stubGlobal("fetch", fetchMock);

    const { getModules } = await import("../../src/utils/module-registry.js");
    await getModules();

    await new Promise((r) => setTimeout(r, 50));

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("getModules — deprecated filter", () => {
  it("excludes deprecated modules regardless of source", async () => {
    const payload = makeRegistryPayload();
    vi.stubGlobal("fetch", makeFetchStub(payload));

    const { getModules } = await import("../../src/utils/module-registry.js");
    const modules = await getModules();

    expect(modules.some((m) => m.deprecated)).toBe(false);
  });
});

// ─── Another shape ────────────────────────────────────────────────────────────

/** A list with one entry changed. */
const changed = (entry: Record<string, unknown>) => {
  const { modules, ...list } = makeRegistryPayload();
  return {
    ...list,
    modules: modules.map((each, index) => (index === 0 ? { ...each, ...entry } : each)),
  };
};
/** Valid JSON, and not a list of modules. */
const NOT_A_LIST = [
  { what: "null", data: null },
  { what: "an array", data: [] },
  { what: "an object with no modules", data: { message: "Service unavailable" } },
  { what: "modules that are no list", data: makeRegistryPayload({ modules: {} }) },
  { what: "a null module", data: makeRegistryPayload({ modules: [null] }) },
  { what: "a module with no npm name", data: changed({ npm: undefined }) },
  { what: "a module with no name to show", data: changed({ displayName: undefined }) },
  { what: "a module with no type", data: changed({ type: undefined }) },
  { what: "a deprecated that is no yes or no", data: changed({ deprecated: "no" }) },
  { what: "a version that is no text", data: changed({ version: 1 }) },
  { what: "services that are no list", data: changed({ provides: "physics" }) },
  { what: "requirements that are no object", data: changed({ requires: ["physics"] }) },
  { what: "a required service that is no text", data: changed({ requires: { services: [1] } }) },
  { what: "an optional service that is no text", data: changed({ requires: { optional: [1] } }) },
  { what: "presets that are no list", data: makeRegistryPayload({ presets: {} }) },
  { what: "a preset with no name", data: makeRegistryPayload({ presets: [{ modules: [] }] }) },
  { what: "a preset with no modules", data: makeRegistryPayload({ presets: [{ name: "a" }] }) },
  {
    what: "a template with no npm name",
    data: makeRegistryPayload({
      presets: [{ name: "a", modules: [], template: { version: "1" } }],
    }),
  },
  {
    what: "a template with no version",
    data: makeRegistryPayload({ presets: [{ name: "a", modules: [], template: { npm: "b" } }] }),
  },
];
const kept = async (): Promise<unknown> => JSON.parse(await fs.readFile(cachePath, "utf8"));
const GOOD = {
  fetchedAt: expect.any(Number),
  data: { ...makeRegistryPayload(), generatedAt: expect.any(String) },
};
/** The npm names that `getModules` gives, or its error as a text. */
async function names(): Promise<string[] | string> {
  const { getModules } = await import("../../src/utils/module-registry.js");
  return getModules().then((modules) => modules.map(({ npm }) => npm), String);
}

describe("getModules — JSON that is not a list of modules", () => {
  it.each(NOT_A_LIST)(
    "an answer with $what is like no answer, and is not kept",
    async ({ data }) => {
      const { logger } = await import("../../src/utils/logger.js");
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
      vi.stubGlobal("fetch", makeFetchStub(data));

      // The list that the package ships with.
      expect(await names()).toContain("@gwenjs/input");
      expect(warn.mock.calls).toEqual([
        ["Could not reach the GWEN module registry. Using bundled offline list."],
      ]);
      await expect(fs.access(cachePath)).rejects.toThrow("ENOENT");

      vi.stubGlobal("fetch", makeFetchStub(makeRegistryPayload()));
      expect(await names()).toEqual(["@gwenjs/physics2d"]);
      expect(await kept()).toEqual(GOOD);
      warn.mockRestore();
    },
  );

  it.each([
    ...NOT_A_LIST.map(({ what, data }) => ({ what, file: { fetchedAt: Date.now(), data } })),
    { what: "no data", file: { fetchedAt: Date.now() } },
    {
      what: "a date that is a text",
      file: { fetchedAt: String(Date.now()), data: makeRegistryPayload() },
    },
  ])("a kept file with $what is replaced by the good answer", async ({ file }) => {
    await fs.writeFile(cachePath, JSON.stringify(file), "utf8");
    vi.stubGlobal("fetch", makeFetchStub(makeRegistryPayload()));

    expect(await names()).toEqual(["@gwenjs/physics2d"]);
    expect(await kept()).toEqual(GOOD);
  });

  it("a wrong answer of the refresh leaves the kept list as it is", async () => {
    const near = { fetchedAt: Date.now() - 3_500_000, data: makeRegistryPayload() };
    await fs.writeFile(cachePath, JSON.stringify(near), "utf8");
    const fetchMock = makeFetchStub({});
    vi.stubGlobal("fetch", fetchMock);

    expect(await names()).toEqual(["@gwenjs/physics2d"]);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await new Promise((done) => setTimeout(done, 50));

    expect(await kept()).toEqual(near);
  });

  it.each([
    { what: "a new field", entry: { news: 1 } },
    { what: "a new type", entry: { type: "partner" } },
    { what: "no `deprecated`", entry: { deprecated: undefined } },
    // No command reads these fields.
    ...["name", "description", "repo", "website", "category", "compatibility"].flatMap((field) => [
      { what: `no \`${field}\``, entry: { [field]: undefined } },
      { what: `another \`${field}\``, entry: { [field]: [1] } },
    ]),
    { what: "another `starter`", entry: { starter: {} } },
    { what: "another `hookNamespace`", entry: { hookNamespace: [1] } },
    { what: "other required plugins", entry: { requires: { plugins: {} } } },
  ])("a later list, with $what in a module, is used and kept", async ({ entry }) => {
    const later = { ...changed(entry), news: [2] };
    vi.stubGlobal("fetch", makeFetchStub(later));

    expect(await names()).toEqual(["@gwenjs/physics2d"]);
    expect(await kept()).toEqual({
      fetchedAt: expect.any(Number),
      data: JSON.parse(JSON.stringify(later)),
    });
  });
});

/** How the kept file cannot be written: the way sets the path, or takes it away. */
const NOT_WRITTEN = [
  {
    what: "a file is in place of the folder",
    way: async () => {
      await fs.writeFile(path.join(tempDir, "file"), "mine", "utf8");
      process.env["GWEN_REGISTRY_CACHE_PATH"] = path.join(tempDir, "file", "kept.json");
    },
    code: "EEXIST",
  },
  {
    // As in a folder that is read-only: the folder is there, and the write fails.
    what: "a folder is in place of the file",
    way: async () => {
      await fs.mkdir(path.join(tempDir, "kept.json"));
      process.env["GWEN_REGISTRY_CACHE_PATH"] = path.join(tempDir, "kept.json");
    },
    code: "EISDIR",
  },
  {
    what: "the system knows no home folder",
    way: async () => {
      delete process.env["GWEN_REGISTRY_CACHE_PATH"];
      vi.spyOn(os, "homedir").mockImplementation(() => {
        throw new Error("ENOENT: no home");
      });
    },
    code: "ENOENT",
  },
];

describe("getModules — a kept file that cannot be written", () => {
  it.each(NOT_WRITTEN)("uses the answer, and says no network failure: $what", async (each) => {
    const { logger } = await import("../../src/utils/logger.js");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const debug = vi.spyOn(logger, "debug").mockImplementation(() => {});
    await each.way();
    vi.stubGlobal("fetch", makeFetchStub(makeRegistryPayload()));

    expect(await names()).toEqual(["@gwenjs/physics2d"]);
    expect(warn.mock.calls).toEqual([]);
    expect(debug.mock.calls).toEqual([
      [expect.stringContaining(`The module list is not kept: ${each.code}`)],
    ]);
  });
});
