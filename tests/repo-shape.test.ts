import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");

/** Text of a repository file, or "" when it is absent: a red run is an assertion, not ENOENT. */
function read(path: string): string {
  try {
    return readFileSync(join(root, path), "utf8");
  } catch {
    return "";
  }
}

describe("repository shape", () => {
  const ci = read(".github/workflows/ci.yml");

  it("runs the conformance workflow with profile package, pinned by a full sha, beside the stack job", () => {
    expect(ci).toMatch(
      /uses: gwenjs\/gwen\/\.github\/workflows\/plugin-conformance\.yml@[0-9a-f]{40}\b/,
    );
    expect(ci).toMatch(/profile: package\b/);
    expect(ci).toMatch(/^ {2}stack:/m);
  });

  it("makes CI Status wait for the conformance job and read its result", () => {
    expect(ci).toMatch(/needs: \[[^\]]*\bconformance\b[^\]]*\]/);
    expect(ci).toMatch(/needs\.conformance\.result/);
  });
});
