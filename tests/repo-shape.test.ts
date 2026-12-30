import { execSync } from "node:child_process";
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

  it("finds the gwen stack by commit with latest-run.mjs, never with gh run list", () => {
    const lookups = ci.match(
      /^ +run: node \.gwen-stack\/scripts\/stack\/latest-run\.mjs --branch "\$GWEN_REF" >> "\$GITHUB_OUTPUT"$/gm,
    );
    expect(ci).not.toContain("gh run list");
    expect(lookups).toHaveLength(1);
    expect(ci.match(/^ +run-id: \$\{\{ steps\.stack-run\.outputs\.run-id \}\}$/gm)).toHaveLength(1);
  });

  it("makes CI Status wait for the conformance job and read its result", () => {
    expect(ci).toMatch(/needs: \[[^\]]*\bconformance\b[^\]]*\]/);
    expect(ci).toMatch(/needs\.conformance\.result/);
  });

  /** The test files that vitest takes with these arguments, which `pnpm test` gives to it too. */
  const filesOf = (args: string): string[] => {
    const command = `node_modules/.bin/vitest list --filesOnly ${args}`;
    const listed = execSync(command, { cwd: root, encoding: "utf8" });
    return listed.split("\n").filter((file) => file.startsWith("tests/"));
  };

  it("runs each test file in exactly one part of the stack job", () => {
    const parts = [...ci.matchAll(/^ +tests: (.+)$/gm)].map(([, args = ""]) => filesOf(args));

    expect(parts.flat().sort()).toEqual(filesOf("").sort());
    expect(parts.map((files) => files.length > 0)).toEqual([true, true, true]);
    // Without its arguments, a part runs all the tests.
    expect(ci.match(/^ +- part: /gm)).toHaveLength(parts.length);
    expect(ci).toContain("TESTS: ${{ matrix.tests }}\n");
    expect(ci).toContain('--cmd "pnpm test $TESTS"');
  });

  it("installs a browser in each part of the stack job whose tests name one, and in no other", () => {
    /** The file, and the files of `tests/` that it imports, in turn. */
    const withImports = (file: string): string[] => {
      const all = new Set([file]);
      for (const each of all) {
        const imports = /\b(?:from|import)(?:[\s(]|\/\*(?:(?!\*\/).)*\*\/)*["'`](\.[^"'`]+)/g;
        for (const [, from = ""] of read(each).matchAll(imports)) {
          const imported = join(each, "..", from).replace(/\.[jt]s$/, "");
          if (imported.startsWith("tests/")) all.add(`${imported}.ts`).add(`${imported}/index.ts`);
        }
      }
      return [...all];
    };
    const COMMENT = /^\s*(?:\/\/.*|\*\/|\/?\*(?:(?!\*\/).)*(?:\*\/)?)/gm;
    // Out of a comment. This file names them too, and opens no browser.
    const namesBrowser = (file: string) =>
      file !== "tests/repo-shape.test.ts" &&
      /playwright|chromium/i.test(read(file).replace(COMMENT, ""));
    const install = "pnpm exec playwright install --with-deps chromium";
    const parts = ci.split(/^ +- part: /m).slice(1);

    const users = parts.map((part) => {
      const [, args = ""] = /^ +tests: (.+)$/m.exec(part) ?? [];
      return filesOf(args).filter((file) => withImports(file).some(namesBrowser));
    });
    const installs = parts.map((part) => part.includes(`\n            browser: ${install}\n`));

    expect(users.slice(1)).toEqual([[], []]);
    expect(installs).toEqual([true, false, false]);
    expect(users.map((files) => files.length > 0)).toEqual(installs);
    expect(parts.map((part) => /^ +browser:/m.test(part))).toEqual(installs);
    expect(ci.match(/playwright\S* install/g)).toHaveLength(1);
    expect(ci).toContain("INSTALL_BROWSER: ${{ matrix.browser }}\n");
    expect(ci).toContain('${INSTALL_BROWSER:+--cmd "$INSTALL_BROWSER"} \\\n');
  });

  it("makes CI Status wait for each part of the stack job, in 15 minutes at most", () => {
    const status = ci.slice(ci.indexOf("  ci-status:\n"));
    expect(status).toMatch(/needs: \[[^\]]*\bstack\b[^\]]*\]/);
    expect(status).toContain('"${{ needs.stack.result }}"       != "success"');
    // Without it, a red part skips the job, which is then not red.
    expect(status).toContain("if: always()\n");
    expect(ci).toContain("fail-fast: false\n");
    expect(ci).not.toMatch(/continue-on-error|max-parallel/);
    expect(ci.match(/timeout-minutes: .+/g)).toEqual(["timeout-minutes: 15"]);
  });

  // These tests read the workflow text. They do not prove the GitHub run.
  const docs = read(".github/workflows/deploy-docs.yml");

  it("the docs workflow installs without the @gwenjs stack pins", () => {
    expect(docs).not.toContain("setup-node-pnpm");
    expect(docs).not.toMatch(/pnpm install --frozen-lockfile/);
    expect(docs).toContain(
      '("dependencies","devDependencies","peerDependencies","peerDependenciesMeta")',
    );
    expect(docs).toContain('startswith("@gwenjs/")');
    expect(docs).toContain("pnpm install --no-frozen-lockfile --ignore-scripts");
    const strip = docs.indexOf('startswith("@gwenjs/")');
    const install = docs.indexOf("pnpm install --no-frozen-lockfile --ignore-scripts");
    const build = docs.indexOf("pnpm docs:build");
    expect(strip).toBeGreaterThan(-1);
    expect(strip).toBeLessThan(install);
    expect(install).toBeLessThan(build);
  });

  it("the docs workflow builds on pull requests to main and deploys from main only", () => {
    expect(docs).toMatch(/pull_request:\s*\n\s*branches:\s*\[main\]/);
    expect(docs).toMatch(
      /^ {2}deploy:\n(?: {4,}\S.*\n)*? {4}if: github\.ref == 'refs\/heads\/main'$/m,
    );
    const build = docs.slice(docs.indexOf("  build:\n"), docs.indexOf("  deploy:\n"));
    expect(build).toContain("run: pnpm docs:build");
    expect(build).not.toMatch(/^ {4}if:/m);
  });

  it("the docs workflow keeps pull request runs out of the pages concurrency group", () => {
    expect(docs).toContain(
      "group: ${{ github.event_name == 'pull_request' && format('pages-pr-{0}', github.event.pull_request.number) || 'pages' }}",
    );
  });

  // Without "packages", release-please reads the config, finds no package and opens no release.
  it("release-please finds the package, and its tags stay like v0.1.0", () => {
    expect(JSON.parse(read("release-please-config.json"))).toMatchObject({
      "include-component-in-tag": false,
      packages: { ".": { "package-name": JSON.parse(read("package.json")).name } },
    });
    expect(Object.keys(JSON.parse(read(".release-please-manifest.json")))).toEqual(["."]);
  });

  it("only a push on main of this repository starts a release", () => {
    const release = read(".github/workflows/release.yml").replace(/\s+/g, " ");
    expect(release).toContain("on: workflow_run:");
    expect(release).toContain("branches: [main]");
    // `branches` reads the name of the head: a branch of a fork can be named main too.
    expect(release).toContain(
      "release-please: name: Release Please runs-on: ubuntu-latest if: >- " +
        "github.event.workflow_run.conclusion == 'success' && " +
        "github.event.workflow_run.event == 'push' && " +
        "github.event.workflow_run.head_repository.full_name == github.repository permissions:",
    );
    // A skipped release job skips the job that needs it.
    expect(release).toContain(
      "publish: name: Publish to npm runs-on: ubuntu-latest needs: [release-please] if: needs.release-please.outputs.releases_created == 'true' permissions:",
    );
  });
});
