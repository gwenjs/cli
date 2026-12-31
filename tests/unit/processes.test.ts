/** What a command that fails gives back: its output, its exit code. */
import { describe, expect, it } from "vitest";
import { execSafe } from "../../src/utils/processes.js";

const FAILS = 'console.log("one"); console.error("two"); process.exitCode = 3;';

describe("execSafe", () => {
  it("gives what a command printed before it failed, and its exit code", async () => {
    expect(await execSafe(process.execPath, ["-e", FAILS])).toEqual({
      success: false,
      stdout: "one",
      stderr: "two",
      exitCode: 3,
    });
  });

  it("gives an empty output when it was not kept", async () => {
    const quiet = "process.exitCode = 3;";

    expect(await execSafe(process.execPath, ["-e", quiet], { stdio: "inherit" })).toEqual({
      success: false,
      stdout: "",
      stderr: "",
      exitCode: 3,
    });
  });

  it("gives 1 for a command that does not exist, and why it did not start", async () => {
    expect(await execSafe("gwen-no-such-command", [])).toEqual({
      success: false,
      stdout: "",
      stderr: "",
      exitCode: 1,
      failure: expect.stringContaining("spawn gwen-no-such-command ENOENT"),
    });
  });
});
