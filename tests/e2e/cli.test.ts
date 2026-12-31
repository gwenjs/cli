/**
 * E2E tests for CLI
 * Tests CLI through actual execution
 */

import { describe, it, expect } from "vitest";
import { execa } from "execa";
import { GWEN_BIN } from "../run-gwen.js";

const HELP = [
  ["init", "Scaffold a new GWEN game project"],
  ["dev", "Start development server with hot reload"],
  ["build", "Build project for production"],
  ["prepare", "Generate .gwen/ (tsconfig + types)"],
  ["preview", "Preview production build"],
  ["add", "Install a module and register it in gwen.config.ts"],
  ["eject", "Copy one actor of a kit into src/actors, to change it"],
  ["scaffold", "Scaffold a community plugin package"],
  ["lint", "Lint source code with oxlint"],
  ["format", "Format source code with oxfmt"],
  ["info", "Show the modules of the project and its config"],
  ["doctor", "Check project health"],
];

describe("CLI E2E", () => {
  it("the help gives each command, in this order, with what it does", async () => {
    const { stdout } = await execa("node", [GWEN_BIN, "--help"], { env: { NO_COLOR: "1" } });
    const lines = stdout.split("\n").map((line) => line.trim().split(/ {2,}/));

    expect(stdout).toContain(`USAGE gwen ${HELP.map(([name]) => name).join("|")}\n`);
    expect(lines.filter((line) => line.length === 2)).toEqual(HELP);
  });

  it("should show help", async () => {
    const { stdout } = await execa("node", [GWEN_BIN, "--help"]);
    expect(stdout).toContain("gwen");
    expect(stdout).toContain("prepare");
    expect(stdout).toContain("dev");
    expect(stdout).toContain("build");
  });

  it("should show version", async () => {
    const { stdout } = await execa("node", [GWEN_BIN, "--version"]);
    expect(stdout).toMatch(/0\.\d+\.\d+/);
  });

  it("should show prepare help", async () => {
    const { stdout } = await execa("node", [GWEN_BIN, "prepare", "--help"]);
    expect(stdout).toContain("prepare");
    expect(stdout).toContain("--verbose");
  });

  it("should show dev help with port option", async () => {
    const { stdout } = await execa("node", [GWEN_BIN, "dev", "--help"]);
    expect(stdout).toContain("dev");
    expect(stdout).toContain("--port");
    expect(stdout).toContain("3000");
  });

  it("should show build help with mode option", async () => {
    const { stdout } = await execa("node", [GWEN_BIN, "build", "--help"]);
    expect(stdout).toContain("build");
    expect(stdout).toContain("--mode");
  });

  it("should reject unknown command", async () => {
    const result = await execa("node", [GWEN_BIN, "unknown"], {
      reject: false,
    });
    expect(result.exitCode).not.toBe(0);
  });

  it("should accept global verbose flag", async () => {
    const { stdout } = await execa("node", [GWEN_BIN, "prepare", "--help", "--verbose"]);
    expect(stdout).toContain("prepare");
  });

  it("should accept global debug flag", async () => {
    const { stdout } = await execa("node", [GWEN_BIN, "dev", "--help", "--debug"]);
    expect(stdout).toContain("dev");
  });
});
