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

/** A config holds functions, patterns and Vite plugins: what JSON cannot say is a short text. */
function toJson(value: unknown, parents: readonly object[] = []): Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "function") return "[function]";
  if (typeof value !== "object" || value instanceof RegExp) return String(value);
  if (parents.includes(value)) return "[circular]";
  const inside = [...parents, value];
  if (Array.isArray(value)) return value.map((item) => toJson(item, inside));
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      item === undefined ? [] : [[key, toJson(item, inside)]],
    ),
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
