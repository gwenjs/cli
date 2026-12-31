/**
 * The project of a preset that names a template: the `template/` folder of an npm package.
 *
 * The package is read before any install, in a temporary folder, by `npm` itself: the registry,
 * the scopes and the token of the user apply. Nothing goes to the project before all is ready.
 */

import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { readPackageJSON } from "pkg-types";
import { appendModuleToConfig } from "../../utils/config-writer.js";
import type { PresetTemplate } from "../../utils/module-registry.js";
import { NODE_RANGE } from "../../utils/node-version.js";

/** What `npm install` needs to fetch one package and run nothing of it. */
const NPM_FLAGS = [
  "--no-save",
  "--no-package-lock",
  "--ignore-scripts",
  "--legacy-peer-deps",
  "--no-audit",
  "--no-fund",
  // The error gives its code, whatever the user set.
  "--loglevel=error",
  // By default npm says after 70 s that a connection is refused, and waits 5 min for each answer.
  "--fetch-retry-mintimeout=500",
  "--fetch-retry-maxtimeout=2000",
  "--fetch-timeout=60000",
];

/** The files a template cannot miss. */
const REQUIRED = ["package.json", "gwen.config.ts"];

export interface TemplateProject {
  /** Name written in `package.json`. */
  name: string;
  /** Absolute path of the project: absent, or an empty folder. */
  projectDir: string;
  /** Modules to add to the template: npm name -> range. */
  modules: Record<string, string>;
}

/** Tells if `dir` can receive a project: it is absent, or it is an empty folder. */
export async function isFreeFolder(dir: string): Promise<boolean> {
  const stat = await fs.stat(dir).catch(() => undefined);
  if (stat === undefined) return true;
  return stat.isDirectory() && (await fs.readdir(dir)).length === 0;
}

/**
 * Writes the project of `template` in `project.projectDir`.
 *
 * @throws If the package or its template cannot be read, or a module cannot be added. Nothing is
 * left in the project folder then. The temporary folder is removed in every case.
 */
export async function writeTemplateProject(
  template: PresetTemplate,
  project: TemplateProject,
): Promise<void> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-template-"));
  // Ctrl+C is a `process.exit` in this CLI: only synchronous work is done then. npm is killed
  // first, and its last write can still land: the removal tries again.
  const stopNpm = new AbortController();
  const clean = (): void => {
    stopNpm.abort();
    fsSync.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  };
  process.once("exit", clean);
  try {
    const source = await fetchTemplate(template, tmp, stopNpm.signal);
    await adaptTemplate(source, project);
    copyProject(source, project.projectDir);
  } finally {
    clean();
    process.off("exit", clean);
  }
}

/** Installs the package alone in `tmp`, and gives the path of its `template/` folder. */
async function fetchTemplate(
  { npm, version }: PresetTemplate,
  tmp: string,
  stop: AbortSignal,
): Promise<string> {
  const spec = `${npm}@${version}`;
  const args = ["install", "--prefix", tmp, ...NPM_FLAGS, "--", spec];
  const child = execa("npm", args, { reject: false });
  stop.addEventListener("abort", () => child.kill("SIGKILL"), { once: true });
  const result = await child;
  if (result.failed) {
    if (result.code === "ENOENT") throw new Error("npm did not start (is it installed?)");
    const code = /npm error code (\w+)/.exec(result.stderr)?.[1] ?? result.code;
    throw new Error(`npm install ${spec} failed (${code ?? result.stderr.split("\n")[0]})`);
  }
  const source = path.join(tmp, "node_modules", npm, "template");
  for (const file of REQUIRED) {
    const stat = await fs.stat(path.join(source, file)).catch(() => undefined);
    if (!stat?.isFile()) throw new Error(`${spec} has no template/${file}`);
  }
  return source;
}

/** Gives the template its name, its `engines` when it has none, its `.gitignore`, and the modules it does not have yet. */
async function adaptTemplate(source: string, { name, modules }: TemplateProject): Promise<void> {
  const pkg = await readPackageJSON(source);
  const present = { ...pkg.dependencies, ...pkg.devDependencies };
  const added = Object.entries(modules).filter(([npm]) => !Object.hasOwn(present, npm));
  const adapted = { ...pkg, name, engines: pkg.engines ?? { node: NODE_RANGE } };
  if (added.length > 0) {
    adapted.dependencies = { ...pkg.dependencies, ...Object.fromEntries(added) };
  }
  const text = `${JSON.stringify(adapted, null, 2)}\n`;
  await fs.writeFile(path.join(source, "package.json"), text, "utf8");
  // npm never packs a `.gitignore`: a template carries it under another name.
  const gitignore = path.join(source, "_gitignore");
  if (fsSync.existsSync(gitignore)) await fs.rename(gitignore, path.join(source, ".gitignore"));
  for (const npm of Object.keys(modules)) {
    try {
      await appendModuleToConfig(npm, { configPath: path.join(source, "gwen.config.ts") });
    } catch (cause: unknown) {
      const why = 'template/gwen.config.ts has no "modules: []" array that can take it';
      throw new Error(`${npm} cannot be added, ${why}`, { cause });
    }
  }
}

/**
 * The folder was absent or empty: a copy that stops half way is removed as a whole. The copy is
 * synchronous, so that Ctrl+C waits for its end and never leaves a part of a project.
 */
function copyProject(source: string, projectDir: string): void {
  try {
    fsSync.cpSync(source, projectDir, { recursive: true });
  } catch (error: unknown) {
    fsSync.rmSync(projectDir, { recursive: true, force: true });
    throw error;
  }
}
