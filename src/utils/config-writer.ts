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
import { parseConfig, type ConfigText } from "./config-entry.js";
import { moduleBindingName, moduleImportPath } from "./module-value.js";

/**
 * Options for the config-writer utility.
 */
export interface ConfigWriterOptions {
  /**
   * Absolute path to gwen.config.ts.
   * @default process.cwd() + '/gwen.config.ts'
   */
  configPath?: string;
  /** The options of the modules, as code, by the name of the module. */
  moduleOptions?: ModuleOptions;
  /**
   * Checks the game once the modules are in the file: its code can drop an entry of the text. When it
   * throws, the file gets its old text back.
   */
  verify?: () => Promise<void>;
}

type ModuleOptions = Readonly<Record<string, string>>;

/** The config cannot be written. `lines` is what to write in it by hand, or to take out of it. */
export class ConfigWriteError extends Error {
  override name = "ConfigWriteError";
  constructor(
    message: string,
    readonly lines: string,
    options?: ErrorOptions,
    /** The lines are in the file, and its old text could not be put back. */
    readonly isLeftChanged = false,
  ) {
    super(message, options);
  }
}

/**
 * Registers modules in gwen.config.ts as imported values: adds `import <name> from '<module>/module'`
 * after the last import, and `<name>(<options>)` at the start of the `modules` array, so the last
 * module of the list comes first. The entries already there stay as they are.
 *
 * A module that the array has already is left out. With options for such a module, nothing is written:
 * they have no place in the text. Nor for a module that the code uses elsewhere, as in another list: a
 * second call can break the game. A failure changes nothing.
 *
 * @param moduleNames - The npm package names of the modules to register.
 * @param options    - Optional overrides (e.g. custom configPath).
 * @throws {ConfigWriteError} If the config file cannot be read or written, has no `modules: [` array,
 * has a module of `moduleOptions` already, uses a module elsewhere, or fails `verify`.
 */
export async function appendModuleToConfig(
  moduleNames: string | readonly string[],
  options: ConfigWriterOptions = {},
): Promise<void> {
  const { configPath = path.join(process.cwd(), "gwen.config.ts"), moduleOptions = {} } = options;
  const content = await fs.readFile(configPath, "utf8").catch(() => undefined);
  const config = await parseConfig(content ?? "");
  const asked = [...new Set([moduleNames].flat())];
  const isThere = (name: string) => config.entries.some((entry) => isFrom(name, sourceOf(entry)));
  const isUsed = (name: string) =>
    config.imports.some((each) => each.isUsed && each.from === moduleImportPath(name));
  const refused = asked.filter((name) => (isThere(name) ? moduleOptions[name] : isUsed(name)));
  const missing = asked.filter((name) => refused.includes(name) || !isThere(name));
  if (missing.length > 0 && (content === undefined || refused.length > 0 || !config.list)) {
    let reason = `Could not find the list of modules of the config in ${configPath}`;
    if (refused.length > 0) reason = `${configPath} already uses ${refused.join(", ")}`;
    if (content === undefined) reason = `Could not read config file at ${configPath}`;
    const lines = linesOf(missing, config, moduleOptions);
    throw new ConfigWriteError(`[GWEN:ConfigWriter] ${reason}`, lines);
  }

  const before = content ?? "";
  let text = before;
  let isWritten = false;
  try {
    for (const name of missing) text = await withModule(text, name, moduleOptions);
    if (text !== before) {
      await replaceFile(configPath, text);
      isWritten = true;
    }
    await options.verify?.();
  } catch (error: unknown) {
    const because = { cause: error };
    if (isWritten) {
      await replaceFile(configPath, before).catch((failure: unknown) => {
        const state = `${configPath} is changed, and its old text could not be put back`;
        const reason = `${parseError(error)}\n${state}: ${parseError(failure)}`;
        const lines = linesOf(missing, config, moduleOptions);
        throw new ConfigWriteError(reason, lines, because, true);
      });
    }
    throw new ConfigWriteError(parseError(error), linesOf(asked, config, moduleOptions), because);
  }
}

/** Atomic write: write to a sibling temp file then rename. */
async function replaceFile(file: string, text: string): Promise<void> {
  const tmpPath = `${file}.tmp`;
  try {
    await fs.writeFile(tmpPath, text, "utf8");
    await fs.rename(tmpPath, file);
  } catch (error: unknown) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Exact match: '@gwenjs/physics' must not match '@gwenjs/physics2d'. */
const isFrom = (name: string, source: string) =>
  source === name || source === moduleImportPath(name);

/** What an entry of `modules` comes from: the path of its import, or the string that it is. */
const sourceOf = ({ own, text }: ConfigText["entries"][number]) => own?.from ?? text;

/** The name of the `./module` import of the module, when the config has it. */
const importOf = (moduleName: string, { imports }: ConfigText) =>
  imports.find(({ from, isDefault }) => isDefault && from === moduleImportPath(moduleName))?.name;

async function withModule(
  content: string,
  moduleName: string,
  options: ModuleOptions,
): Promise<string> {
  const config = await parseConfig(content);
  if (!config.list) return content;
  const own = importOf(moduleName, config);
  const binding = own ?? moduleBindingName(moduleName, new Set(config.names));
  const withEntry = insertEntry(content, config.list, `${binding}(${options[moduleName] ?? ""})`);
  if (own !== undefined) return withEntry;
  return insertImport(withEntry, config, binding, moduleImportPath(moduleName));
}

/** What `withModule` would write for these modules, to write by hand. An import that is there stays. */
function linesOf(names: readonly string[], config: ConfigText, options: ModuleOptions): string {
  const taken = new Set(config.names);
  const imports: string[] = [];
  const calls: string[] = [];
  for (const name of names) {
    const own = importOf(name, config);
    const binding = own ?? moduleBindingName(name, taken);
    taken.add(binding);
    if (own === undefined) imports.push(`  import ${binding} from "${moduleImportPath(name)}";\n`);
    calls.unshift(`${binding}(${options[name] ?? ""}), `);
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

/** Adds the default import after the last one before `modules`, in the quote style of that import. */
function insertImport(
  content: string,
  { lastImport }: ConfigText,
  binding: string,
  importPath: string,
): string {
  const quote = lastImport?.source.raw?.[0] ?? "'";
  const line = `import ${binding} from ${quote}${importPath}${quote}`;
  if (!lastImport) return `${line}\n${content}`;
  const rest = content.slice(lastImport.end);
  // A comment on the line of an import stays there.
  const comment = /^[ \t]*(?:\/\/.*)?(?=\r?\n|$)/.exec(rest)?.[0];
  const before = content.slice(0, lastImport.end) + (comment ?? "");
  return `${before}\n${line}${comment === undefined ? "\n" : ""}${rest.slice(comment?.length ?? 0)}`;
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
  const { entries } = await parseConfig(await fs.readFile(configPath, "utf8").catch(() => ""));
  return entries.map((entry) => sourceOf(entry).replace(/\/module$/, "")).filter(Boolean);
}
