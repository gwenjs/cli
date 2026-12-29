/** What `gwen info` says of a project: one content, as JSON or as text. */

import type { GwenApp, ResolvedGwenConfig } from "@gwenjs/app/resolve";

type Json = null | string | number | boolean | Json[] | { [key: string]: Json };

export interface ProjectInfo {
  readonly configFile: string;
  readonly modules: readonly { name: string; broughtBy?: string; options: Json }[];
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
    modules: modules.map(({ name, broughtBy, options }) => ({
      name,
      ...(broughtBy === undefined ? {} : { broughtBy }),
      options: toJson(options),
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

/** The text of `gwen info`: the tree of the modules, then the rest of the config. */
export function infoText(info: ProjectInfo): string {
  const under = (parent: string | undefined) =>
    info.modules.filter(({ broughtBy }) => broughtBy === parent);
  const branch = (parent: string | undefined, indent = ""): string[] =>
    under(parent).flatMap(({ name, options }, index, all) => {
      const last = index === all.length - 1;
      const inside = `${indent}${last ? "   " : "│  "}`;
      const bar = under(name).length > 0 ? "│    " : "     ";
      return [
        `${indent}${last ? "└─ " : "├─ "}${name}`,
        ...values(options).map((line) => `${inside}${bar}${line}`),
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
    ...values(info.config).map((line) => `  ${line}`),
  ].join("\n");
}

/** One line for each value, `gravity.y: 900`. A list is one value. */
function values(value: Json, path = ""): string[] {
  const isRecord = typeof value === "object" && value !== null && !Array.isArray(value);
  const entries = isRecord ? Object.entries(value) : [];
  if (entries.length === 0) return path === "" ? [] : [`${path}: ${JSON.stringify(value)}`];
  return entries.flatMap(([key, item]) => {
    const name = /^[\w$-]+$/.test(key) ? key : JSON.stringify(key);
    return values(item, path === "" ? name : `${path}.${name}`);
  });
}
