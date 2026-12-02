import { join } from "node:path";
import { checkSnapshot } from "@gwenjs/plugin-conformance";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");

// Reads dist: `pnpm build` first.
describe("public API", () => {
  it("lists the built exports of the package in public-api.snap.json", async () => {
    const report = await checkSnapshot(root);
    expect(report.findings).toEqual([]);
  });
});
