/**
 * The `tsconfig.json` of the project. It extends the generated `.gwen/tsconfig.json`, and its
 * `include` has the generated types. The command only inserts text: all that the author wrote,
 * comments and layout, stays as it is.
 */

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import * as path from "node:path";
import {
  applyEdits,
  getNodeValue,
  parseTree,
  stripComments,
  type Edit,
  type Node,
  type ParseError,
} from "jsonc-parser";
import { logger } from "../../utils/logger.js";
import { isRecord } from "../types/guards.js";

/**
 * A project `include` replaces the one of `.gwen/tsconfig.json` (TypeScript does not merge it), so
 * the generated types (auto-import globals) are in the program only if the project lists them.
 */
const TYPES_GLOB = ".gwen/types/**/*.d.ts";

/** What the project extends. */
const GWEN_TSCONFIG = "./.gwen/tsconfig.json";

/** `entry` names the file of {@link GWEN_TSCONFIG}. The extension is optional for TypeScript. */
const isGwenTsconfig = (projectDir: string, entry: string): boolean => {
  const named = path.resolve(projectDir, entry.replaceAll("\\", "/"));
  return [named, `${named}.json`].includes(path.resolve(projectDir, GWEN_TSCONFIG));
};

/** TypeScript looks for a package with this name. */
const isPackage = (entry: string): boolean => !path.isAbsolute(entry) && !/^\.\.?[\\/]/.test(entry);

export async function ensureProjectTsconfig(projectDir: string): Promise<void> {
  const file = path.join(projectDir, "tsconfig.json");

  if (!existsSync(file)) {
    const created = { extends: GWEN_TSCONFIG, include: ["src", "*.ts", TYPES_GLOB] };
    await fs.writeFile(file, JSON.stringify(created, null, 2) + "\n", "utf-8");
    logger.debug("✅ tsconfig.json created");
    return;
  }

  const raw = await fs.readFile(file, "utf-8");
  const mark = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = raw.slice(mark.length);
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: true });
  if (!root || errors.length > 0) {
    logger.warn(
      `tsconfig.json cannot be read: it is not changed. Add "extends": "${GWEN_TSCONFIG}". If it has an "include", add "${TYPES_GLOB}" to it`,
    );
    return;
  }
  if (root.type !== "object") {
    logger.warn("tsconfig.json is not an object — it is not changed");
    return;
  }

  const extended = valueOf(root, "extends");
  const bases = extended ? pathsOf(projectDir, extended) : [];
  if (!bases) {
    logger.warn(
      'tsconfig.json: "extends" is not a path or a list of paths — the file is not changed',
    );
    return;
  }

  const isAdded = !bases.some(({ isOurs }) => isOurs);
  const edits = extended
    ? extendEdits(text, extended, bases, isAdded)
    : [firstProperty(text, root)];
  // No `include` key: the project inherits the one of .gwen/tsconfig.json, which lists the types.
  const include = valueOf(root, "include");
  if (include?.type === "array" && !getNodeValue(include).includes(TYPES_GLOB)) {
    edits.push(...append(text, include, TYPES_GLOB));
  }
  if (edits.length > 0) {
    await fs.writeFile(file, mark + applyEdits(text, edits), "utf-8");
    logger.debug("✅ tsconfig.json patched to extend .gwen/tsconfig.json and include its types");
  }
  if (isAdded && bases.length > 0) {
    const names = bases.map(({ value }) => `"${value}"`).join(", ");
    logger.info(`tsconfig.json: "extends" has "${GWEN_TSCONFIG}" now, after ${names}`);
  }

  const after = isAdded ? [] : bases.slice(bases.map(({ isOurs }) => isOurs).lastIndexOf(true) + 1);
  await checkModule(projectDir, after, valueOf(root, "compilerOptions"));
}

// ─── Text ─────────────────────────────────────────────────────────────────────

/** The value of `key`. For a key that is there twice, TypeScript reads the last one. */
function valueOf(root: Node, key: string): Node | undefined {
  const named = (root.children ?? []).filter(({ children }) => children?.[0]?.value === key);
  return named.at(-1)?.children?.[1];
}

/** A path of `extends`, and where it is. */
interface Base {
  value: string;
  isOurs: boolean;
  offset: number;
}

/** The paths of `extends`, or `undefined` when it is not a path or a list of paths. */
function pathsOf(projectDir: string, extended: Node): Base[] | undefined {
  const paths: Base[] = [];
  for (const node of extended.type === "array" ? (extended.children ?? []) : [extended]) {
    const value: unknown = getNodeValue(node);
    if (typeof value !== "string" || value === "") return undefined;
    paths.push({ value, isOurs: isGwenTsconfig(projectDir, value), offset: node.offset });
  }
  return paths;
}

const insert = (offset: number, content: string): Edit => ({ offset, length: 0, content });

/** Ours joins the end of `extends`: the last one wins, so the types of GWEN always arrive. */
function extendEdits(text: string, extended: Node, bases: Base[], isAdded: boolean): Edit[] {
  if (!isAdded) {
    return bases
      .filter(({ value, isOurs }) => isOurs && isPackage(value))
      .map(({ offset }) => insert(offset + 1, "./"));
  }
  if (extended.type === "array") return append(text, extended, GWEN_TSCONFIG);
  const end = extended.offset + extended.length;
  return [insert(extended.offset, "["), insert(end, `, "${GWEN_TSCONFIG}"]`)];
}

/** `extends`, as the first property of the file. */
function firstProperty(text: string, root: Node): Edit {
  const [first] = root.children ?? [];
  const property = `"extends": "${GWEN_TSCONFIG}"${first ? "," : ""}`;
  const inside = text.slice(root.offset + 1, root.offset + root.length - 1);
  if (inside.includes("\n")) {
    const indent = first ? indentOf(text, first.offset) : undefined;
    return insert(
      afterComment(text, root.offset + 1),
      `${lineEnd(text)}${indent ?? "  "}${property}`,
    );
  }
  return insert(root.offset + 1, first ? ` ${property}` : ` ${property} `);
}

/** `value`, as the last entry of `list`: on its own line when the list ends on another line. */
function append(text: string, list: Node, value: string): Edit[] {
  const last = list.children?.at(-1);
  const close = list.offset + list.length - 1;
  if (!last) {
    const start = list.offset + 1;
    if (!text.slice(start, close).includes("\n")) return [insert(start, `"${value}"`)];
    // One level more than the end of the list. The property itself is one level deep.
    const indent =
      (indentOf(text, close) ?? "") + (indentOf(text, list.parent?.offset ?? 0) || "  ");
    return [insert(afterComment(text, start), `${lineEnd(text)}${indent}"${value}"`)];
  }
  const end = last.offset + last.length;
  const rest = text.slice(end, close);
  if (!rest.includes("\n")) return [insert(end, `, "${value}"`)];

  // After the last entry, only comments and a comma can come before the end of the list.
  const hasComma = stripComments(rest).includes(",");
  const line = `${lineEnd(text)}${indentOf(text, last.offset) ?? "    "}"${value}"`;
  const at = insert(end + rest.trimEnd().length, hasComma ? `${line},` : line);
  return hasComma ? [at] : [insert(end, ","), at];
}

/** `offset`, or the end of the line when only comments come before it: they stay there. */
const afterComment = (text: string, offset: number): number =>
  offset +
  (/^[ \t]*(?:\/\*(?:(?!\*\/)[^])*\*\/[ \t]*)*(?:\/\/.*)?(?=\r?\n)/.exec(text.slice(offset))?.[0]
    .length ?? 0);

const lineEnd = (text: string): string => (text.includes("\r\n") ? "\r\n" : "\n");

/** The spaces before `offset`, or `undefined` when it is not the first of its line. */
const indentOf = (text: string, offset: number): string | undefined =>
  /(?:^|\n)([ \t]*)$/.exec(text.slice(0, offset))?.[1];

// ─── Module ───────────────────────────────────────────────────────────────────

/** The options that say if `module` works with the ones of `.gwen/tsconfig.json`. */
interface ModuleOptions {
  module?: unknown;
  moduleResolution?: unknown;
  verbatimModuleSyntax?: unknown;
}

/**
 * TypeScript refuses `node…` with the `"moduleResolution": "bundler"` of GWEN, and `commonjs` with
 * its `"verbatimModuleSyntax": true`. An option that is `null` takes the one of GWEN away.
 */
function worksWithGwen(options: ModuleOptions): boolean {
  const { moduleResolution: resolution, verbatimModuleSyntax: verbatim } = options;
  const name = String(options.module ?? "esnext");
  if (/^node/i.test(name))
    return resolution === null || /^node(16|next)$/i.test(String(resolution));
  if (/^commonjs$/i.test(name)) return verbatim === null || verbatim === false;
  return /^(es\w+|preserve)$/i.test(name);
}

/** Warns of a `module` of the project, or of a base after ours, that breaks the types. */
async function checkModule(projectDir: string, after: Base[], own?: Node): Promise<void> {
  const value: unknown = own && getNodeValue(own);
  let options: ModuleOptions = {};
  let from = "";
  for (const { value: base } of after) {
    const read = await optionsOf(projectDir, base);
    if ("module" in read) from = base;
    options = { ...options, ...read };
  }
  if (isRecord(value)) {
    if (value["module"] !== undefined) from = "";
    options = { ...options, ...value };
  }
  if (worksWithGwen(options)) return;
  const line = `"module": "${String(options.module)}"`;
  logger.warn(
    from === ""
      ? `tsconfig.json: ${line} does not work with "${GWEN_TSCONFIG}" — take it out`
      : `tsconfig.json: ${line} from "${from}", or from one of its bases, does not work with "${GWEN_TSCONFIG}" — take it out, or write "${GWEN_TSCONFIG}" last in "extends"`,
  );
}

/** The options that TypeScript reads in `base`, and in its own bases. */
async function optionsOf(projectDir: string, base: string): Promise<ModuleOptions> {
  const { ts } = await import("ts-morph"); // Slow to load: only for a base after ours.
  const config = { extends: base, files: [] };
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, projectDir);
  const { module, moduleResolution: resolution, verbatimModuleSyntax: verbatim } = options;
  // TypeScript keeps the name of an option that is `null`, with no value.
  return {
    ...("module" in options && {
      module: module === undefined ? null : ts.ModuleKind[module].toLowerCase(),
    }),
    ...("moduleResolution" in options && {
      moduleResolution: resolution ? ts.ModuleResolutionKind[resolution] : null,
    }),
    ...("verbatimModuleSyntax" in options && { verbatimModuleSyntax: verbatim ?? null }),
  };
}
