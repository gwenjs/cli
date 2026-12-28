/**
 * Integration tests for core functions
 * Tests actual business logic
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import { join } from "pathe";
import os from "node:os";
import { prepare, lint, format } from "../../src";

describe("Core functions integration", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(join(os.tmpdir(), "gwen-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("prepare", () => {
    it("should create .gwen directory", async () => {
      // Create minimal config
      fs.writeFileSync(
        join(tmpDir, "gwen.config.ts"),
        "export default { engine: { maxEntities: 1000 } };",
      );

      const result = await prepare({ projectDir: tmpDir });
      expect(result.success).toBe(true);
      expect(fs.existsSync(join(tmpDir, ".gwen"))).toBe(true);
    });

    it("should generate tsconfig.json", async () => {
      fs.writeFileSync(join(tmpDir, "gwen.config.ts"), "export default { engine: {} };");

      const result = await prepare({ projectDir: tmpDir });
      expect(result.success).toBe(true);
      expect(fs.existsSync(join(tmpDir, ".gwen", "tsconfig.json"))).toBe(true);
    });

    it("should generate auto-imports.d.ts", async () => {
      fs.writeFileSync(join(tmpDir, "gwen.config.ts"), "export default { engine: {} };");

      const result = await prepare({ projectDir: tmpDir });
      expect(result.success).toBe(true);
      expect(fs.existsSync(join(tmpDir, ".gwen", "types", "auto-imports.d.ts"))).toBe(true);
    });

    it("should return list of generated files", async () => {
      fs.writeFileSync(join(tmpDir, "gwen.config.ts"), "export default { engine: {} };");

      const result = await prepare({ projectDir: tmpDir });
      expect(result.files.length).toBeGreaterThan(0);
      expect(result.files.some((f: string) => f.endsWith("auto-imports.d.ts"))).toBe(true);
    });
  });

  // Each test works on a file of its own folder: `path: "."` rewrote the docs of this repository.
  describe("lint", () => {
    it("reports the rule a file breaks and leaves the file as it is", async () => {
      const file = join(tmpDir, "a.ts");
      fs.writeFileSync(file, "export const a = [...[1, 2]];\n");

      const result = await lint({ path: tmpDir });

      expect(result.output).toContain("no-useless-spread");
      expect(fs.readFileSync(file, "utf8")).toBe("export const a = [...[1, 2]];\n");
    });

    it("fixes the file with the fix option", async () => {
      const file = join(tmpDir, "a.ts");
      fs.writeFileSync(file, "export const a = [...[1, 2]];\n");

      const result = await lint({ fix: true, path: tmpDir });

      expect(result).toMatchObject({ success: true, exitCode: 0 });
      expect(fs.readFileSync(file, "utf8")).toBe("export const a = [1, 2];\n");
    });
  });

  describe("format", () => {
    it("writes the formatted file", async () => {
      const file = join(tmpDir, "a.ts");
      fs.writeFileSync(file, "const  a=1\n");

      const result = await format({ path: tmpDir });

      expect(result).toMatchObject({ success: true, exitCode: 0 });
      expect(fs.readFileSync(file, "utf8")).toBe("const a = 1;\n");
    });

    it("refuses an unformatted file with the check option and does not write it", async () => {
      const file = join(tmpDir, "a.ts");
      fs.writeFileSync(file, "const  a=1\n");

      const result = await format({ check: true, path: tmpDir });

      expect(result).toMatchObject({ success: false, exitCode: 1 });
      expect(fs.readFileSync(file, "utf8")).toBe("const  a=1\n");
    });
  });
});
