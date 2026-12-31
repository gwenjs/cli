/** `pnpm typecheck` reads each file of the tests (#98). */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");
/** What a test writes: removed after it. */
const made: string[] = [];
afterEach(async () => {
  for (const each of made.splice(0)) await rm(each, { recursive: true, force: true });
});

/** What `tsc` prints, with errors of type or not. A `tsc` that fails and prints nothing rejects. */
const tsc = (...args: string[]): Promise<string> =>
  new Promise((done, fail) => {
    const options = { cwd: root, maxBuffer: 1 << 26 };
    execFile("node_modules/.bin/tsc", args, options, (error, stdout) =>
      error && stdout === "" ? fail(error) : done(stdout),
    );
  });

/** A new folder in the repository, so that the packages resolve. Git and `pnpm typecheck` ignore it. */
async function folder(): Promise<string> {
  const generated = path.join(root, "tests/.generated");
  await mkdir(generated, { recursive: true });
  const dir = await mkdtemp(path.join(generated, "typecheck-"));
  made.push(dir);
  return dir;
}

/**
 * Each file of code of `tests/`, JavaScript too: `tsc` does not read it, so it is refused.
 * Not `tests/.generated`: other tests write and remove files there.
 */
async function testFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(path.join(root, "tests"), { withFileTypes: true })) {
    if (entry.name === ".generated") continue;
    const name = `tests/${entry.name}`;
    if (!entry.isDirectory()) files.push(name);
    else
      for (const file of await readdir(path.join(root, name), { recursive: true }))
        files.push(`${name}/${file.split(path.sep).join("/")}`);
  }
  return files.filter((file) => /\.[cm]?[jt]sx?$/.test(file)).sort();
}

describe("pnpm typecheck", () => {
  it("runs the types of src, then those of the tests", async () => {
    const manifest = await readFile(path.join(root, "package.json"), "utf8");
    const [line] = manifest.match(/"typecheck": .*/) ?? [];

    expect(line).toBe('"typecheck": "tsc --noEmit && tsc -p tsconfig.test.json",');
  });

  it("reads each file of tests/", async () => {
    const files = await tsc("-p", "tsconfig.test.json", "--listFilesOnly");
    const read = files
      .split("\n")
      .map((file) => path.relative(root, file).split(path.sep).join("/"))
      .filter((file) => file.startsWith("tests/") && !file.startsWith("tests/.generated/"))
      // Read, but `skipLibCheck` hides its errors.
      .filter((file) => !/\.d\.[cm]?ts$/.test(file));
    const all = await testFiles();

    expect(all.length).toBeGreaterThan(70);
    expect(read.sort()).toEqual(all);
  });

  it("tells an error in a new file of tests/, with its name", async () => {
    // The same two configs, on a folder with one new test.
    const copy = await folder();
    for (const config of ["tsconfig.json", "tsconfig.test.json"])
      await copyFile(path.join(root, config), path.join(copy, config));
    await mkdir(path.join(copy, "tests/unit"), { recursive: true });
    await writeFile(path.join(copy, "tests/unit/new.ts"), "export const a: string = 1;\n");

    expect(await tsc("-p", path.join(copy, "tsconfig.test.json"), "--pretty", "false")).toContain(
      "/tests/unit/new.ts(1,14): error TS2322",
    );
  });

  it.runIf(existsSync(path.join(root, "node_modules/@gwenjs/input")))(
    "reads the types of the real @gwenjs/input when it is installed",
    async () => {
      expect(await tsc("-p", "tsconfig.test.json", "--listFilesOnly")).toContain(
        "/@gwenjs/input/dist/index.d.ts",
      );
    },
  );
});
