/**
 * Tests for src/vite-config-builder.ts
 */

import { describe, it, expect } from "vitest";
import os from "node:os";
import path from "node:path";
import type { IndexHtmlTransformContext, Plugin } from "vite";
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

  it("the production build drops the entry script tag the source HTML carries", async () => {
    const config = await buildViteConfig(projectDir, "gwen.config.ts", { mode: "production" });
    const strip = (config.plugins ?? [])
      .flat()
      .find(
        (plugin): plugin is Plugin =>
          typeof plugin === "object" &&
          plugin !== null &&
          "name" in plugin &&
          plugin.name === "gwen-cli:strip-entry-tag",
      );
    expect(strip).toBeDefined();
    // Build only: in `gwen dev` the source tag is the only entry script and must stay.
    expect(strip?.apply).toBe("build");
    const hook = strip?.transformIndexHtml;
    // Post: Vite emits the entry chunk from the source tag before the plugin strips it.
    expect(typeof hook === "object" && "order" in hook ? hook.order : undefined).toBe("post");
    const handler = typeof hook === "object" && "handler" in hook ? hook.handler : undefined;
    if (!handler) throw new Error("gwen-cli:strip-entry-tag has no transformIndexHtml handler");
    // The handler ignores `this`: call it as a plain function.
    const run: (html: string, ctx: IndexHtmlTransformContext) => unknown = handler;

    const built =
      '<html><head><script type="module" src="/assets/index.js"></script></head>' +
      '<body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>';
    const html = await run(built, { path: "/index.html", filename: "index.html" });

    expect(html).toContain('<script type="module" src="/assets/index.js"></script>');
    expect(html).not.toContain("/@gwenjs/gwen-entry");
  });
});
