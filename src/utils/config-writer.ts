/**
 * config-writer — utility for appending modules to gwen.config.ts
 *
 * Reads the project's gwen.config.ts, checks whether a module is already
 * registered, and if not imports its `./module` export and calls it in the `modules` array.
 *
 * @example
 * ```typescript
 * await appendModuleToConfig('@gwenjs/physics')
 * ```
 */

import fs from "node:fs/promises";
import path from "node:path";
import { parseError } from "../core/types/guards.js";
import {
  boundNames,
  findModulesArray,
  moduleBindingName,
  moduleImportPath,
  moduleImports,
  splitEntries,
} from "./module-value.js";

/**
 * Options for the config-writer utility.
 */
export interface ConfigWriterOptions {
  /**
   * Absolute path to gwen.config.ts.
   * @default process.cwd() + '/gwen.config.ts'
   */
  configPath?: string;
}

/** The config cannot be written. `lines` is what to write in it by hand. */
export class ConfigWriteError extends Error {
  override name = "ConfigWriteError";
  constructor(
    message: string,
    readonly lines: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/**
 * Registers modules in gwen.config.ts as imported values: adds `import <name> from '<module>/module'`
 * after the last import, and `<name>()` at the start of the `modules` array, so the last module of the
 * list comes first. The entries already there stay as they are.
 *
 * A module that is already listed by name, or whose `./module` export is already imported, is left
 * out. There is one write, to a temp path that is then renamed: a failure changes nothing.
 *
 * @param moduleNames - The npm package names of the modules to register.
 * @param options    - Optional overrides (e.g. custom configPath).
 * @throws {ConfigWriteError} If the config file cannot be read or written, or has no `modules: [` array.
 */
export async function appendModuleToConfig(
  moduleNames: string | readonly string[],
  options: ConfigWriterOptions = {},
): Promise<void> {
  const configPath = options.configPath ?? path.join(process.cwd(), "gwen.config.ts");
  const content = await fs.readFile(configPath, "utf8").catch(() => undefined);
  const asked = new Set([moduleNames].flat());
  const missing = [...asked].filter((name) => !hasModule(content ?? "", name));
  if (missing.length === 0) return;
  const lines = linesOf(missing, content ?? "");
  if (content === undefined || !findModulesArray(content)) {
    const reason =
      content === undefined
        ? `Could not read config file at ${configPath}`
        : `Could not find 'modules: [' in ${configPath}`;
    throw new ConfigWriteError(`[GWEN:ConfigWriter] ${reason}`, lines);
  }

  // Atomic write: write to a sibling temp file then rename.
  const tmpPath = `${configPath}.tmp`;
  try {
    await fs.writeFile(tmpPath, missing.reduce(withModule, content), "utf8");
    await fs.rename(tmpPath, configPath);
  } catch (error: unknown) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw new ConfigWriteError(parseError(error), lines, { cause: error });
  }
}

/** Exact quoted match: '@gwenjs/physics' must not match '@gwenjs/physics2d'. */
function hasModule(content: string, moduleName: string): boolean {
  return [moduleName, moduleImportPath(moduleName)].some(
    (listed) => content.includes(`'${listed}'`) || content.includes(`"${listed}"`),
  );
}

function withModule(content: string, moduleName: string): string {
  const array = findModulesArray(content);
  if (!array) return content;
  const binding = moduleBindingName(moduleName, boundNames(content));
  const withEntry = insertEntry(content, array, `${binding}()`);
  return insertImport(withEntry, binding, moduleImportPath(moduleName));
}

/** What `withModule` would write for these modules, to write by hand. */
function linesOf(moduleNames: readonly string[], content: string): string {
  const taken = new Set(boundNames(content));
  const imports: string[] = [];
  const calls: string[] = [];
  for (const name of moduleNames) {
    const binding = moduleBindingName(name, taken);
    taken.add(binding);
    imports.push(`  import ${binding} from "${moduleImportPath(name)}";\n`);
    calls.unshift(`${binding}(), `);
  }
  return `${imports.join("")}\n  modules: [${calls.join("")}…]\n`;
}

/** Puts `entry` first in the array, on its own line when the array spans lines or is empty. */
function insertEntry(
  content: string,
  array: { open: number; close: number },
  entry: string,
): string {
  const { open, close } = array;
  const body = content.slice(open + 1, close);
  const lineStart = content.lastIndexOf("\n", open) + 1;
  const lineIndent = /^[ \t]*/.exec(content.slice(lineStart))?.[0] ?? "";
  if (body.trim() === "") {
    return `${content.slice(0, open + 1)}\n${lineIndent}  ${entry},\n${lineIndent}${content.slice(close)}`;
  }
  const entryIndent = /^[ \t]*\n(?:[ \t]*\n)*([ \t]*)/.exec(body)?.[1];
  const inserted = entryIndent === undefined ? `${entry}, ` : `\n${entryIndent}${entry},`;
  return content.slice(0, open + 1) + inserted + content.slice(open + 1);
}

/** Adds the default import after the last import, in the quote style of that import. */
function insertImport(content: string, binding: string, importPath: string): string {
  let end = -1;
  let quote = "'";
  for (const match of content.matchAll(/^import\b[\s\S]*?(['"])[^'"\n]*\1;?[ \t]*$/gm)) {
    end = match.index + match[0].length;
    quote = match[1] ?? quote;
  }
  const line = `import ${binding} from ${quote}${importPath}${quote}`;
  if (end === -1) return `${line}\n${content}`;
  return `${content.slice(0, end)}\n${line}${content.slice(end)}`;
}

/**
 * Lists the module names written in the `modules` array of gwen.config.ts, in order: a string
 * entry gives its name, an imported module value the package of its `./module` import. Returns an
 * empty list when the file or the array is absent.
 *
 * @param options - Optional overrides (e.g. custom configPath).
 */
export async function readConfiguredModules(options: ConfigWriterOptions = {}): Promise<string[]> {
  const configPath = options.configPath ?? path.join(process.cwd(), "gwen.config.ts");
  let content: string;
  try {
    content = await fs.readFile(configPath, "utf8");
  } catch {
    return [];
  }
  const array = findModulesArray(content);
  if (!array) return [];
  const imports = moduleImports(content);
  const names: string[] = [];
  for (const entry of splitEntries(content.slice(array.open + 1, array.close))) {
    const literal = /^(['"])([^'"]+)\1$/.exec(entry)?.[2];
    const binding = /^[A-Za-z_$][\w$]*/.exec(entry)?.[0];
    const name = literal ?? (binding === undefined ? undefined : imports.get(binding));
    if (name !== undefined) names.push(name);
  }
  return names;
}
