/**
 * Unit tests for `detectPackageManager`
 *
 * Tests that the utility correctly identifies the package manager from lock files.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { detectPackageManager } from "../../src/utils/package-manager.js";

/** Creates an isolated temp directory for each test. */
async function makeTempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "gwen-pm-test-"));
}

describe("detectPackageManager", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await makeTempDir();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("detects pnpm when pnpm-lock.yaml is present", async () => {
    await fs.writeFile(path.join(tmpDir, "pnpm-lock.yaml"), "", "utf8");
    expect(detectPackageManager(tmpDir)).toBe("pnpm");
  });

  it("detects yarn when yarn.lock is present", async () => {
    await fs.writeFile(path.join(tmpDir, "yarn.lock"), "", "utf8");
    expect(detectPackageManager(tmpDir)).toBe("yarn");
  });

  it("detects bun when bun.lockb is present", async () => {
    await fs.writeFile(path.join(tmpDir, "bun.lockb"), "", "utf8");
    expect(detectPackageManager(tmpDir)).toBe("bun");
  });

  it("detects bun when bun.lock (Bun 1.1+ text format) is present", async () => {
    await fs.writeFile(path.join(tmpDir, "bun.lock"), "", "utf8");
    expect(detectPackageManager(tmpDir)).toBe("bun");
  });

  it("falls back to npm when no lock file is present", async () => {
    expect(detectPackageManager(tmpDir)).toBe("npm");
  });

  it("returns a known PackageManager string", async () => {
    const valid = ["pnpm", "npm", "yarn", "bun"];
    const result = detectPackageManager(tmpDir);
    expect(valid).toContain(result);
  });

  it("prefers pnpm over yarn when both lock files exist", async () => {
    await fs.writeFile(path.join(tmpDir, "pnpm-lock.yaml"), "", "utf8");
    await fs.writeFile(path.join(tmpDir, "yarn.lock"), "", "utf8");
    expect(detectPackageManager(tmpDir)).toBe("pnpm");
  });
});

describe("detectPackageManager, in a workspace", () => {
  let top: string;
  const write = async (file: string, text = "") => {
    await fs.mkdir(path.dirname(path.join(top, file)), { recursive: true });
    await fs.writeFile(path.join(top, file), text);
  };

  beforeEach(async () => {
    top = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-pm-workspace-"));
    await write("games/one/package.json", "{}");
  });
  afterEach(() => fs.rm(top, { recursive: true, force: true }));

  const detected = () => detectPackageManager(path.join(top, "games/one"));
  const ROOT = '{ "workspaces": ["games/*"] }';

  it.each([
    { own: "yarn.lock", manager: "yarn" },
    { own: "package-lock.json", manager: "npm" },
  ])("$own of the game wins over the lock file of the root", async ({ own, manager }) => {
    await write("package.json", ROOT);
    await write("bun.lock");
    await write(`games/one/${own}`);

    expect(detected()).toBe(manager);
  });

  it("the lock file of a folder between the game and the root wins over the one of the root", async () => {
    await write("package.json", ROOT);
    await write("bun.lock");
    await write("games/yarn.lock");

    expect(detected()).toBe("yarn");
  });

  it("does not read a lock file above the root of the workspace", async () => {
    await write("yarn.lock");
    await write("games/package.json", '{ "workspaces": ["one"] }');

    expect(detected()).toBe("npm");
  });

  it.each([
    { git: "a folder", file: ".git/HEAD" },
    { git: "a file, as in a worktree", file: ".git" },
  ])(
    "does not read a lock file above the root of the repository of the game ($git)",
    async (each) => {
      await write("package.json", ROOT);
      await write("yarn.lock");
      await write(`games/one/${each.file}`);

      expect(detected()).toBe("npm");
    },
  );

  it("reads the lock file at the root of the repository", async () => {
    await write("package.json", ROOT);
    await write("yarn.lock");
    await write(".git/HEAD");

    expect(detected()).toBe("yarn");
  });

  it("does not read a lock file above a game that is in no workspace", async () => {
    await write("package.json", "{}");
    await write("yarn.lock");

    expect(detected()).toBe("npm");
  });

  it("no lock file: npm", async () => {
    await write("package.json", ROOT);

    expect(detected()).toBe("npm");
  });
});

describe("runInstall", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-pm-install-test-"));
    vi.resetModules();
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    vi.resetModules();
  });

  it("calls pnpm add with packages (no dev flag)", async () => {
    await fs.writeFile(path.join(tmpDir, "pnpm-lock.yaml"), "", "utf8");
    const execaMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock("execa", () => ({ execa: execaMock }));
    const { runInstall } = await import("../../src/utils/package-manager.js");
    await runInstall(["@gwenjs/physics2d"], { cwd: tmpDir });
    expect(execaMock).toHaveBeenCalledWith(
      "pnpm",
      ["add", "@gwenjs/physics2d"],
      expect.objectContaining({ cwd: tmpDir }),
    );
  });

  it("appends --save-dev for pnpm when dev=true", async () => {
    await fs.writeFile(path.join(tmpDir, "pnpm-lock.yaml"), "", "utf8");
    const execaMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock("execa", () => ({ execa: execaMock }));
    const { runInstall } = await import("../../src/utils/package-manager.js");
    await runInstall(["@gwenjs/physics2d"], { dev: true, cwd: tmpDir });
    expect(execaMock).toHaveBeenCalledWith(
      "pnpm",
      ["add", "@gwenjs/physics2d", "--save-dev"],
      expect.objectContaining({ cwd: tmpDir }),
    );
  });

  it("calls npm install with packages (no dev flag)", async () => {
    const execaMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock("execa", () => ({ execa: execaMock }));
    const { runInstall } = await import("../../src/utils/package-manager.js");
    await runInstall(["some-pkg"], { cwd: tmpDir });
    expect(execaMock).toHaveBeenCalledWith(
      "npm",
      ["install", "some-pkg"],
      expect.objectContaining({ cwd: tmpDir }),
    );
  });

  it("calls yarn add --dev when dev=true", async () => {
    await fs.writeFile(path.join(tmpDir, "yarn.lock"), "", "utf8");
    const execaMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock("execa", () => ({ execa: execaMock }));
    const { runInstall } = await import("../../src/utils/package-manager.js");
    await runInstall(["some-pkg"], { dev: true, cwd: tmpDir });
    expect(execaMock).toHaveBeenCalledWith(
      "yarn",
      ["add", "some-pkg", "--dev"],
      expect.objectContaining({ cwd: tmpDir }),
    );
  });

  it("calls bun add --dev when dev=true", async () => {
    await fs.writeFile(path.join(tmpDir, "bun.lockb"), "", "utf8");
    const execaMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock("execa", () => ({ execa: execaMock }));
    const { runInstall } = await import("../../src/utils/package-manager.js");
    await runInstall(["some-pkg"], { dev: true, cwd: tmpDir });
    expect(execaMock).toHaveBeenCalledWith(
      "bun",
      ["add", "some-pkg", "--dev"],
      expect.objectContaining({ cwd: tmpDir }),
    );
  });

  it.each([
    { pm: "npm", lock: "package-lock.json", args: ["install", "--include-workspace-root"] },
    { pm: "pnpm", lock: "pnpm-lock.yaml", args: ["install", "--no-frozen-lockfile"] },
    // Without the flag, yarn 1 does not see that a folder of `node_modules` is gone. yarn 4 refuses it.
    { pm: "yarn", version: "1.22.22", lock: "yarn.lock", args: ["install", "--check-files"] },
    { pm: "yarn", version: "4.19.0", lock: "yarn.lock", args: ["install", "--no-immutable"] },
    { pm: "bun", lock: "bun.lock", args: ["install"] },
  ])(
    "with no package, $pm $version installs what the game lists, dev or not",
    async ({ pm, version, lock, args }) => {
      await fs.writeFile(path.join(tmpDir, lock), "", "utf8");
      const execaMock = vi.fn().mockResolvedValue({ stdout: version });
      vi.doMock("execa", () => ({ execa: execaMock }));
      const { runInstall } = await import("../../src/utils/package-manager.js");
      await runInstall([], { dev: true, cwd: tmpDir });
      expect(execaMock).toHaveBeenLastCalledWith(pm, args, { cwd: tmpDir, stdio: "inherit" });
    },
  );

  it("supports multiple packages in a single call", async () => {
    await fs.writeFile(path.join(tmpDir, "pnpm-lock.yaml"), "", "utf8");
    const execaMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock("execa", () => ({ execa: execaMock }));
    const { runInstall } = await import("../../src/utils/package-manager.js");
    await runInstall(["pkg-a", "pkg-b"], { cwd: tmpDir });
    expect(execaMock).toHaveBeenCalledWith(
      "pnpm",
      ["add", "pkg-a", "pkg-b"],
      expect.objectContaining({ cwd: tmpDir }),
    );
  });

  const YAML = "pnpm-workspace.yaml";
  const ROOT = { "package.json": '{ "workspaces": ["packages/*"] }' };
  it.each([
    { game: "a root of pnpm", files: { [YAML]: "packages:\n  - packages/*\n" }, flag: "-w" },
    { game: "a root of pnpm, quoted", files: { [YAML]: '"packages": ["a/*"]\n' }, flag: "-w" },
    // pnpm writes its settings there too.
    { game: "a game of pnpm with settings", files: { [YAML]: "autoInstallPeers: false\n" } },
    { game: "a game of pnpm", files: {} },
    { game: "a root of yarn 1", version: "1.22.22", files: ROOT, flag: "-W" },
    { game: "a root of yarn 4", version: "4.19.0", files: ROOT },
    { game: "a game of yarn 1", version: "1.22.22", files: { "package.json": "{}" } },
    { game: "a game of yarn 1 with no package.json", version: "1.22.22", files: {} },
  ])("$game: adds with $flag, and shows it", async ({ files, version, flag }) => {
    const pm = version === undefined ? "pnpm" : "yarn";
    const lock = version === undefined ? "pnpm-lock.yaml" : "yarn.lock";
    for (const [name, text] of Object.entries({ ...files, [lock]: "" })) {
      await fs.writeFile(path.join(tmpDir, name), text);
    }
    const execaMock = vi.fn().mockResolvedValue({ stdout: version });
    vi.doMock("execa", () => ({ execa: execaMock }));
    const { installCommand, runInstall } = await import("../../src/utils/package-manager.js");

    await runInstall(["pkg-a"], { cwd: tmpDir });

    const args = flag === undefined ? ["add"] : ["add", flag];
    expect(execaMock).toHaveBeenLastCalledWith(pm, [...args, "pkg-a"], expect.anything());
    expect(await installCommand(["pkg-a"], { cwd: tmpDir, dev: true })).toBe(
      `${pm} ${args.join(" ")} -D "pkg-a"`,
    );
    // The machine can have no yarn, and the author sees the command.
    execaMock.mockRejectedValue(new Error("absent"));
    const without = pm === "yarn" ? ["add"] : args;
    expect(await installCommand(["pkg-a"], { cwd: tmpDir })).toBe(
      `${pm} ${without.join(" ")} "pkg-a"`,
    );
  });
});
