/** Who already brings a plugin to the game, in which version, and where its options go. */

import fs from "node:fs/promises";
import path from "node:path";
import type { GwenApp } from "@gwenjs/app/resolve";
import { readPackageJSON } from "pkg-types";

type Modules = GwenApp["modules"];

export interface Bringer {
  /** `meta.name` of the module that brings the plugin. */
  readonly by: string;
  /** Absent when no entry of the config leads to the plugin. */
  readonly place?: Place;
}

/** Where the options of the plugin go, from an entry of the config. */
export interface Place {
  /** `meta.name` of the module of that entry. */
  readonly kit: string;
  /** Its index in `modules`. */
  readonly index: number;
  /** `{ modules: { input: { … } } }` */
  readonly options: string;
}

/**
 * The modules that bring `plugin`. Empty when none does, and when the game lists it too: its options
 * are then in its own entry.
 *
 * @param options - The options of the plugin to write in each place, as code.
 */
export function bringersOf(
  plugin: string,
  modules: Modules,
  options = "{ /* options */ }",
): Bringer[] {
  if (modules.find(({ name }) => name === plugin)?.broughtBy === undefined) return [];
  return modules.flatMap(({ name: by, brings }) =>
    brings
      .filter(({ module }) => module === plugin)
      .map(({ at }) => {
        const place = placeOf(at, modules, options);
        return place === undefined ? { by } : { by, place };
      }),
  );
}

/** The name of a slot as a key in code. */
export const slotKey = (slot: string) =>
  /^[A-Za-z_$][\w$]*$/.test(slot) ? slot : JSON.stringify(slot);

/** Reads the path of a slot, `modules.0.modules.<slot>`. A slot can have a dot in its name. */
function placeOf(at: string, modules: Modules, inner: string): Place | undefined {
  for (const { name: kit, brings } of modules) {
    const slot = brings.find((each) => each.at === at)?.slot;
    if (slot === undefined) continue;
    const options = `{ modules: { ${slotKey(slot)}: ${inner} } }`;
    const parent = at.slice(0, -`.modules.${slot}`.length);
    const index = /^modules\.(\d+)$/.exec(parent)?.[1];
    return index === undefined
      ? placeOf(parent, modules, options)
      : { kit, index: Number(index), options };
  }
  return undefined;
}

/**
 * The version of `plugin` that its kit runs. The game has to install that one: another version is a
 * second copy, or takes the place of the one of the kit.
 */
export async function versionInUse(
  plugin: string,
  modules: Modules,
  projectDir: string,
): Promise<string | undefined> {
  const chain = [plugin];
  for (const name of chain) {
    const by = modules.find((each) => each.name === name)?.broughtBy;
    if (by !== undefined) chain.push(by);
  }
  let dir = projectDir;
  // A local module is no package: the search goes on from the same folder.
  for (const name of chain.reverse()) dir = (await packageDir(name, dir)) ?? dir;
  const manifest = await readPackageJSON(dir);
  return manifest.name === plugin ? manifest.version : undefined;
}

/**
 * The folder of the package `name` for a file of `from`, as Node finds it. None for a package that is
 * half installed: its `package.json` is not a JSON object.
 */
export async function packageDir(name: string, from: string): Promise<string | undefined> {
  const dir = path.join(from, "node_modules", name);
  const text = fs.readFile(path.join(dir, "package.json"), "utf8");
  const isRead = await text.then(JSON.parse).then(
    (json: unknown) => typeof json === "object" && json !== null,
    () => false,
  );
  if (isRead) return fs.realpath(dir);
  const parent = path.dirname(from);
  return parent === from ? undefined : packageDir(name, parent);
}
