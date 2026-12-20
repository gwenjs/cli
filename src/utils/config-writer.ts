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

/**
 * Registers a module in gwen.config.ts as an imported value: adds
 * `import <name> from '<module>/module'` after the last import, and `<name>()` at the start of the
 * `modules` array. The entries already there stay as they are.
 *
 * Idempotent: if the module is already listed by name or its `./module` export is already
 * imported, does nothing. Writes the file atomically by writing to a temp path then renaming.
 *
 * @param moduleName - The npm package name of the module to register.
 * @param options    - Optional overrides (e.g. custom configPath).
 * @throws If the config file cannot be read or if the `modules: [` array is not found in the file.
 */
export async function appendModuleToConfig(
  moduleName: string,
  options: ConfigWriterOptions = {},
): Promise<void> {
  const configPath = options.configPath ?? path.join(process.cwd(), "gwen.config.ts");

  let content: string;
  try {
    content = await fs.readFile(configPath, "utf8");
  } catch {
    throw new Error(`[GWEN:ConfigWriter] Could not read config file at ${configPath}`);
  }

  // Exact quoted match: '@gwenjs/physics' must not match '@gwenjs/physics2d'.
  const importPath = moduleImportPath(moduleName);
  for (const listed of [moduleName, importPath]) {
    if (content.includes(`'${listed}'`) || content.includes(`"${listed}"`)) return;
  }

  const array = findModulesArray(content);
  if (!array) {
    throw new Error(`[GWEN:ConfigWriter] Could not find 'modules: [' in ${configPath}`);
  }

  const binding = moduleBindingName(moduleName, boundNames(content));
  const withEntry = insertEntry(content, array, `${binding}()`);
  const newContent = insertImport(withEntry, binding, importPath);

  // Atomic write: write to a sibling temp file then rename.
  const tmpPath = `${configPath}.tmp`;
  await fs.writeFile(tmpPath, newContent, "utf8");
  await fs.rename(tmpPath, configPath);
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
