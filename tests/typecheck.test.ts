/** `pnpm typecheck` reads the tests, except the files of one list, which only gets shorter (#98). */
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

/** The files of `tests/` in the `exclude` of `tsconfig.test.json`: the list. */
async function listed(): Promise<string[]> {
  const config = await readFile(path.join(root, "tsconfig.test.json"), "utf8");
  const [, exclude = ""] = /"exclude": \[([^\]]*)\]/.exec(config) ?? [];
  return [...exclude.matchAll(/"(tests\/[^"]+\.ts)"/g)].map(([, file = ""]) => file).sort();
}

/** Each TypeScript file of `tests/`. Not `tests/.generated`: other tests write and remove files there. */
async function testFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(path.join(root, "tests"), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const name = `tests/${entry.name}`;
    if (!entry.isDirectory()) files.push(name);
    else
      for (const file of await readdir(path.join(root, name), { recursive: true }))
        files.push(`${name}/${file.split(path.sep).join("/")}`);
  }
  return files.filter((file) => /\.[cm]?tsx?$/.test(file)).sort();
}

describe("pnpm typecheck", () => {
  it("runs the types of src, then those of the tests", async () => {
    const manifest = await readFile(path.join(root, "package.json"), "utf8");
    const [line] = manifest.match(/"typecheck": .*/) ?? [];

    expect(line).toBe('"typecheck": "tsc --noEmit && tsc -p tsconfig.test.json",');
  });

  it("reads each file of tests/, except those of the list", async () => {
    const files = await tsc("-p", "tsconfig.test.json", "--listFilesOnly");
    const read = files
      .split("\n")
      .map((file) => path.relative(root, file).split(path.sep).join("/"))
      .filter((file) => file.startsWith("tests/") && !file.startsWith("tests/."));
    const list = await listed();
    const all = await testFiles();

    expect(all.length).toBeGreaterThan(70);
    expect([...read, ...list].sort()).toEqual(all);
  });

  // Exact, so that a file that leaves the list lowers it. Never raise it.
  it("the list has 16 files", async () => {
    expect((await listed()).length).toBe(16);
  });

  it("the list has the files that still have an error, and no other", async () => {
    const config = path.join(await folder(), "tsconfig.json");
    await writeFile(
      config,
      JSON.stringify({
        extends: "../../../tsconfig.test.json",
        include: [`${root}/src/**/*`, `${root}/tests/**/*`],
        exclude: [`${root}/tests/.generated`],
      }),
    );
    const errors = await tsc("-p", config, "--pretty", "false");
    // The file of each error, or the whole line of an error that is not in a test.
    const files = errors
      .split("\n")
      .filter((line) => /error TS\d+/.test(line))
      .map((line) => /^(tests\/[^(]+)\(/.exec(line)?.[1] ?? line);

    expect([...new Set(files)].sort()).toEqual(await listed());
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
