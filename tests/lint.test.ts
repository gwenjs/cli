/**
 * `pnpm lint` applies the rules of the other GWEN repositories to each file of `src`, `tests` and
 * `scripts` (#143).
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");
/** What a test writes: removed after it. */
const made: string[] = [];
afterEach(async () => {
  for (const each of made.splice(0)) await rm(each, { recursive: true, force: true });
});

/** The config of the lint. */
const config = () => readFile(path.join(root, "oxlint.json"), "utf8");

/** What the lint prints in `folder`. A lint that stops before the end, on its config for example, fails. */
async function lint(folder: string, named: string, format: string): Promise<string> {
  const args = ["--config", named, "--format", format, "src", "tests", "scripts"];
  const options = { cwd: folder, maxBuffer: 1 << 26 };
  const { failed, printed } = await new Promise<{ failed: boolean; printed: string }>((done) => {
    execFile(path.join(root, "node_modules/.bin/oxlint"), args, options, (error, out) =>
      done({ failed: error !== null, printed: out }),
    );
  });
  if (failed) expect(printed).toMatch(/\d+ problems?\s*$|"number_of_files"/);
  return printed;
}

/** Each error of the lint in `folder`, with the config of the file `named`: `<file> <rule>`. */
async function errors(folder: string, named: string): Promise<string[]> {
  const printed = await lint(folder, named, "unix");
  // The last line says how many there are: a line that is not read makes the count wrong.
  const [, count] = /(\d+) problems?\s*$/.exec(printed) ?? [];
  const found = [...printed.matchAll(/^(.+?):\d+:\d+: .*\[(\w+)\/(.+)\]$/gm)];
  expect(found.length).toBe(Number(count ?? 0));
  return found.flatMap(([, file, level, rule]) => (level === "Error" ? [`${file} ${rule}`] : []));
}

/** A folder out of the repository. `git` ignores nothing there. */
async function folder(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "gwen-lint-")));
  made.push(dir);
  return dir;
}

/** What `git ls-files` names in the three folders. */
const git = (...args: string[]): Promise<string[]> =>
  new Promise((done, fail) => {
    const folders = ["--", "src", "tests", "scripts"];
    execFile("git", ["ls-files", ...args, ...folders], { cwd: root }, (error, out) =>
      error ? fail(error) : done(out.split("\n").filter(Boolean)),
    );
  });

/** The files on the disk: git still names one that is removed and not staged. */
async function onDisk(...args: string[]): Promise<string[]> {
  const removed = await git("-d");
  return (await git(...args)).filter((name) => !removed.includes(name));
}

describe("pnpm lint", () => {
  it("passes the config of the repository, on src, tests and scripts", async () => {
    const manifest = await readFile(path.join(root, "package.json"), "utf8");

    expect(JSON.parse(manifest)).toMatchObject({
      scripts: { lint: "oxlint --config oxlint.json src tests scripts" },
    });
  });

  it("has each rule of renderer-canvas, at the same level, and leaves no file out of one", async () => {
    expect(JSON.parse(await config())).toEqual({
      $schema:
        "https://raw.githubusercontent.com/oxc-project/oxc/main/npm/oxlint/configuration_schema.json",
      rules: {
        "no-unused-vars": "error",
        "no-var": "error",
        "prefer-const": "error",
        eqeqeq: "error",
        "no-console": "warn",
        "typescript/no-explicit-any": "error",
        "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
        "typescript/no-non-null-assertion": "error",
        "typescript/ban-ts-comment": [
          "error",
          { "ts-ignore": true, "ts-expect-error": "allow-with-description" },
        ],
      },
      env: { browser: true, node: true },
      ignorePatterns: ["dist/**", "node_modules/**"],
    });
  });

  // An ignore file, or a folder with a name such as `dist`, takes files out of the lint in silence.
  it("reads each file of code of the three folders", async () => {
    const [, count] =
      /"number_of_files": (\d+)/.exec(await lint(root, "oxlint.json", "json")) ?? [];
    // On the disk, ignored by git or not. Other tests write in `tests/.generated`.
    const all = await onDisk("-c", "-o", "-x", "tests/.generated/");

    expect(all.length).toBeGreaterThan(150);
    expect(Number(count)).toBe(all.filter((name) => /\.[cm]?[jt]sx?$/.test(name)).length);
  });

  it("finds no error in the repository", async () => {
    expect(await errors(root, "oxlint.json")).toEqual([]);
  });

  it.each([
    { code: "typescript(no-explicit-any)", line: "export const a = (b: any) => b;" },
    { code: "typescript(consistent-type-assertions)", line: "export const a = {} as object;" },
    { code: "typescript(no-non-null-assertion)", line: "export const a = (b?: Date) => b!;" },
    { code: "eslint(no-unused-vars)", line: "const a = 1;" },
  ])("refuses a new $code in each folder", async ({ code, line }) => {
    const copy = await folder();
    await writeFile(path.join(copy, "oxlint.json"), await config());
    for (const each of ["src", "tests", "scripts"]) {
      await mkdir(path.join(copy, each));
      await writeFile(path.join(copy, each, "new.ts"), `${line}\nexport const c = [1] as const;\n`);
    }

    expect((await errors(copy, "oxlint.json")).sort()).toEqual([
      `scripts/new.ts ${code}`,
      `src/new.ts ${code}`,
      `tests/new.ts ${code}`,
    ]);
  });

  it("no comment turns a rule off", async () => {
    const off = new RegExp(["oxlint", "eslint"].map((tool) => `${tool}-disable`).join("|"));
    const names = await onDisk();
    const texts = await Promise.all(names.map((name) => readFile(path.join(root, name), "utf8")));

    expect(names.length).toBeGreaterThan(100);
    expect(names.filter((_, index) => off.test(texts[index] ?? ""))).toEqual([]);
  });
});
