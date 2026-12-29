/** What `gwen info` says of a project: one content, as JSON or as text. */

import type { GwenApp, ResolvedGwenConfig } from "@gwenjs/app/resolve";

type Module = GwenApp["modules"][number];
type Json = null | string | number | boolean | Json[] | { [key: string]: Json };

export interface ProjectInfo {
  readonly configFile: string;
  readonly modules: readonly {
    name: string;
    broughtBy?: string;
    options: Json;
    /** Who gave each value of `options`. `at`: where it is written, or where the game writes its own. */
    sources: Module["sources"];
  }[];
  /** Every other key of the config. */
  readonly config: Json;
}

/**
 * @param configFile - Absolute path of the config.
 * @param config - The resolved config. Its `modules` are replaced by the resolved ones.
 * @param modules - From `GwenApp.modules`, in setup order.
 */
export function projectInfo(
  configFile: string,
  config: ResolvedGwenConfig,
  modules: GwenApp["modules"],
): ProjectInfo {
  const { modules: _, ...rest } = config;
  return {
    configFile,
    modules: modules.map(({ name, broughtBy, options, sources }) => ({
      name,
      ...(broughtBy === undefined ? {} : { broughtBy }),
      options: toJson(options),
      sources,
    })),
    config: toJson(rest),
  };
}

/**
 * Lists and plain objects stay as they are. The rest that a config holds, such as functions and the
 * objects of a Vite plugin, is a short text. `looped` keeps the objects that hold themselves: each
 * one is written once, or many linked objects would be written again on each path.
 */
function toJson(
  value: unknown,
  parents: readonly object[] = [],
  looped: Set<object> = new Set(),
): Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "function") return "[function]";
  if (typeof value !== "object" || value instanceof RegExp) return String(value);
  if (value instanceof Date || value instanceof URL) return value.toJSON();
  if (parents.includes(value)) {
    for (const parent of parents.slice(parents.indexOf(value))) looped.add(parent);
  }
  if (looped.has(value)) return "[circular]";
  const inside = [...parents, value];
  if (Array.isArray(value)) return value.map((item) => toJson(item, inside, looped));
  const made: unknown = Object.getPrototypeOf(value)?.constructor ?? Object;
  if (made !== Object) return `[${(typeof made === "function" && made.name) || "object"}]`;
  return Object.fromEntries(
    Object.entries(Object.getOwnPropertyDescriptors(value)).flatMap(([key, property]) => {
      if (!property.enumerable) return [];
      const item: unknown = property.get === undefined ? property.value : "[getter]";
      return item === undefined ? [] : [[key, toJson(item, inside, looped)]];
    }),
  );
}

/** The text of `gwen info`: the tree of the modules, who gave each value, the rest of the config. */
export function infoText(info: ProjectInfo): string {
  const under = (parent: string | undefined) =>
    info.modules.filter(({ broughtBy }) => broughtBy === parent);
  const branch = (parent: string | undefined, indent = ""): string[] =>
    under(parent).flatMap(({ name, options, sources }, index, all) => {
      const last = index === all.length - 1;
      const inside = `${indent}${last ? "   " : "│  "}`;
      const bar = under(name).length > 0 ? "│    " : "     ";
      return [
        `${indent}${last ? "└─ " : "├─ "}${name}`,
        ...values(options).map((each) => `${inside}${bar}${line(each)}${author(each, sources)}`),
        ...branch(name, inside),
      ];
    });
  const tree = info.modules.length === 0 ? ["none"] : branch(undefined);
  return [
    info.configFile,
    "",
    "Modules",
    ...tree,
    "",
    "Config",
    ...values(info.config).map((each) => `  ${line(each)}`),
  ].join("\n");
}

interface Value {
  readonly path: readonly string[];
  readonly value: Json;
}

/** Each value with its keys. A list is one value. */
function values(value: Json, path: readonly string[] = []): Value[] {
  const isRecord = typeof value === "object" && value !== null && !Array.isArray(value);
  const entries = isRecord ? Object.entries(value) : [];
  if (entries.length === 0) return path.length === 0 ? [] : [{ path, value }];
  return entries.flatMap(([key, item]) => values(item, [...path, key]));
}

/** `gravity.y: 900` */
function line({ path, value }: Value): string {
  const keys = path.map((key) => (/^[\w$-]+$/.test(key) ? key : JSON.stringify(key)));
  return `${keys.join(".")}: ${JSON.stringify(value)}`;
}

/** Who gave the value: `(game)`, `(default)`, `(module <name>)` or `(unknown)`. */
function author({ path }: Value, sources: Module["sources"]): string {
  const keys = JSON.stringify(path);
  const source = sources.find((each) => JSON.stringify(each.path) === keys);
  // gwen gives no author to an object that holds itself.
  if (source === undefined) return "  (unknown)";
  return `  (${source.from === "module" ? `module ${source.module}` : source.from})`;
}
