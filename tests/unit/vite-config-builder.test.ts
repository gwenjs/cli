/**
 * Tests for src/vite-config-builder.ts
 */

import { describe, it, expect } from "vitest";
import os from "node:os";
import path from "node:path";
import { buildViteConfig } from "../../src/vite-config-builder.js";

// buildViteConfig only builds a config object: it reads nothing from projectDir and starts no server.
const projectDir = path.join(os.tmpdir(), "gwen-vite-config-test");

describe("buildViteConfig", () => {
  it("the vite config has no COOP/COEP headers on the dev server", async () => {
    const config = await buildViteConfig(projectDir, "gwen.config.ts", { mode: "development" });
    expect(config.server?.port).toBe(3000);
    expect(config.server?.headers).toBeUndefined();
  });

  it("the vite config has no COOP/COEP headers on the preview server", async () => {
    const config = await buildViteConfig(projectDir, "gwen.config.ts", { mode: "production" });
    expect(config.preview?.port).toBe(4173);
    expect(config.preview?.headers).toBeUndefined();
  });
});
