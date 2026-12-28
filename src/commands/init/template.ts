/**
 * The project of a preset that names a template: the `template/` folder of an npm package.
 *
 * The package is read before any install, in a temporary folder, by `npm` itself: the registry,
 * the scopes and the token of the user apply. Nothing goes to the project before all is ready.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readPackageJSON } from "pkg-types";
import { appendModuleToConfig } from "../../utils/config-writer.js";
import type { PresetTemplate } from "../../utils/module-registry.js";
import { execSafe } from "../../utils/processes.js";

/** What `npm install` needs to fetch one package and run nothing of it. */
const NPM_FLAGS = [
  "--no-save",
  "--no-package-lock",
  "--ignore-scripts",
  "--legacy-peer-deps",
  "--no-audit",
  "--no-fund",
  // The defaults of npm wait 70 s before they say that the registry does not answer.
  "--fetch-retry-mintimeout=500",
  "--fetch-retry-maxtimeout=2000",
];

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
  try {
    const source = await fetchTemplate(template, tmp);
    await adaptTemplate(source, project);
    await copyProject(source, project.projectDir);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/** Installs the package alone in `tmp`, and gives the path of its `template/` folder. */
async function fetchTemplate({ npm, version }: PresetTemplate, tmp: string): Promise<string> {
  const spec = `${npm}@${version}`;
  const result = await execSafe("npm", ["install", "--prefix", tmp, ...NPM_FLAGS, "--", spec]);
  if (!result.success) {
    const code = /npm error code (\w+)/.exec(result.stderr)?.[1];
    throw new Error(`npm install ${spec} failed (${code ?? "is npm installed?"})`);
  }
  const source = path.join(tmp, "node_modules", npm, "template");
  const manifest = await fs.stat(path.join(source, "package.json")).catch(() => undefined);
  if (!manifest?.isFile()) throw new Error(`${spec} has no template/package.json`);
  return source;
}

/** Gives the template its name, and the modules it does not have yet. */
async function adaptTemplate(source: string, { name, modules }: TemplateProject): Promise<void> {
  const pkg = await readPackageJSON(source);
  const present = { ...pkg.dependencies, ...pkg.devDependencies };
  const added = Object.entries(modules).filter(([npm]) => !Object.hasOwn(present, npm));
  const adapted = { ...pkg, name };
  if (added.length > 0) {
    adapted.dependencies = { ...pkg.dependencies, ...Object.fromEntries(added) };
  }
  const text = `${JSON.stringify(adapted, null, 2)}\n`;
  await fs.writeFile(path.join(source, "package.json"), text, "utf8");
  for (const npm of Object.keys(modules)) {
    await appendModuleToConfig(npm, { configPath: path.join(source, "gwen.config.ts") });
  }
}

/** The folder was absent or empty: a copy that stops half way is removed as a whole. */
async function copyProject(source: string, projectDir: string): Promise<void> {
  try {
    await fs.cp(source, projectDir, { recursive: true });
  } catch (error: unknown) {
    await fs.rm(projectDir, { recursive: true, force: true });
    throw error;
  }
}
