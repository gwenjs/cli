/** The optional slots of a kit that `gwen add` adds, and the call that leaves some of them out. */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { createJiti } from "jiti";
import {
  GwenApp,
  loadRawGwenConfig,
  resolveGwenConfig,
  resolveModuleEntry,
  type GwenModuleEntry,
  type PackageIssue,
  type ProjectInspection,
} from "@gwenjs/app/resolve";
import { isGwenModuleBare, isGwenModuleCall, moduleValueName } from "@gwenjs/kit/module";
import { parseConfig } from "../utils/config-entry.js";
import { moduleImportPath } from "../utils/module-value.js";
import { slotKey } from "./brought-module.js";
import { describeIssue } from "./needed-packages.js";

export interface OptionalSlot {
  /**
   * The kit that has the slot, and its name there. It stays the same when the place changes: gwen gives
   * a kit that comes by two ways the first place that reaches it.
   */
  readonly id: string;
  /** `camera`, or `my-kit.camera` for a slot of the kit that `my-kit` holds. */
  readonly name: string;
  /** Its place, as gwen says it. Not the name: a slot can have a dot in its name. */
  readonly at: string;
  readonly package: string;
  readonly state: "on" | "off" | "missing";
  /** What keeps its package from loading, when the state is `missing`. */
  readonly issue: PackageIssue | undefined;
  /** Why the slot does not work, on one line. */
  readonly problem: string | undefined;
}

export interface KitSlots {
  readonly slots: readonly OptionalSlot[];
  /** The index of the kit in `modules` of the config. Undefined when the config does not have it. */
  readonly listedAt: number | undefined;
}

/** Between two slots in the path of gwen, `modules.0.modules.my-kit.modules.camera`. */
const IN = ".modules.";

/** `slot` is `other`, or is in the kit that `other` holds. */
export const isWithin = (slot: OptionalSlot, other: OptionalSlot) =>
  `${slot.at}${IN}`.startsWith(`${other.at}${IN}`);

/** `modules` of the options of a kit: `false` for a slot that is left out. */
interface Overrides {
  [slot: string]: false | { modules: Overrides };
}

/**
 * Reads the optional slots of `kit` in the game, as the build would with the kit in the config, and
 * `left` turned off there. When the config has the kit already, it reads the call of the author as it
 * is. It loads the code of the kit, and changes nothing.
 *
 * A slot of `left` that is in another slot of `left` can come back `on` at another place, with the same
 * `id`, when its kit comes by two ways. Give the slots at their new places, and read again.
 *
 * @throws When the package or the config does not load, when `modules()` of the kit throws, or when
 * modules of the game bring each other: gwen then gives no slot.
 * An error in a kit that is always brought is not said: its slots are missing from the list.
 */
export async function readSlots(
  kit: string,
  projectDir: string,
  left: readonly OptionalSlot[],
): Promise<KitSlots> {
  const { config, module, index } = await loadKit(kit, projectDir);
  if (!isGwenModuleBare(module)) return { slots: [], listedAt: undefined };
  const modules = overridesFor(left.map(({ at }) => at.split(IN)));
  const call: GwenModuleEntry = { kind: "gwen:module-call", module, options: undefined, modules };
  const extra = index === -1 ? [call] : [];
  const read = await new GwenApp().inspect(config, { root: projectDir, extra });
  const own = `modules.${index === -1 ? (config.modules ?? []).length : index}`;
  const slots = slotsIn(own, read);
  const isUnread = read.modules.length === 0; // Modules bring each other.
  const found = slots.length > 0 ? [] : errorsOf(read, (each) => isUnread || each === own);
  if (found.length > 0) throw new Error(found.join("\n"));
  return { slots, listedAt: index === -1 ? undefined : index };
}

/** The slots of a module that a kit of the game brings, with their names in that module. */
export async function readBroughtSlots(module: string, projectDir: string) {
  const config = await resolveGwenConfig(projectDir);
  const read = await new GwenApp().inspect(config, { root: projectDir });
  const places = read.modules.flatMap(({ brings }) => brings.filter((is) => is.module === module));
  return places.flatMap(({ at }) => slotsIn(at, read));
}

/**
 * The index of `kit` in `modules` of the config. Undefined when it is not there or does not load.
 *
 * @param options.fresh - Reads the config again.
 */
export async function indexInConfig(
  kit: string,
  projectDir: string,
  options: { readonly fresh?: boolean } = {},
): Promise<number | undefined> {
  const config = await resolveGwenConfig(projectDir, options).catch(() => undefined);
  if (config === undefined) return undefined;
  const { modules = [] } = config;
  const name = await nameAsImported(kit, projectDir);
  // Most modules have the name of their package.
  const index = modules.findIndex((entry) => moduleValueName(entry) === (name ?? kit));
  if (index !== -1) return index;
  if (name !== undefined || modules.length === 0) return undefined;
  const written = await indexInText(kit, projectDir);
  // `...kits` can be empty: the entry is then before its place in the text.
  return written === -1 ? undefined : Math.min(written, modules.length - 1);
}

/**
 * The name of the module of `kit`, imported as the config does it: Node accepts more kinds of packages
 * than `loadKit`. A kit can give a function of its own, which calls its module. Undefined when the
 * kit does not say it, as when that function needs options.
 */
async function nameAsImported(kit: string, projectDir: string): Promise<string | undefined> {
  try {
    const module = await importAsConfig(moduleImportPath(kit), projectDir);
    const isFunction = typeof module === "function" && !isGwenModuleBare(module);
    const entry: unknown = isFunction ? module() : module;
    return isGwenModuleCall(entry) || isGwenModuleBare(entry) ? moduleValueName(entry) : undefined;
  } catch {
    return undefined;
  }
}

/** The index of the entry that names `kit` in the text of the config, -1 for none. */
async function indexInText(kit: string, projectDir: string): Promise<number> {
  const { configFile } = await loadRawGwenConfig(projectDir);
  const { entries, isExact } = await parseConfig(await readFile(configFile, "utf8"));
  return isExact ? entries.findIndex(({ own }) => own?.from === moduleImportPath(kit)) : -1;
}

/** The config, the module of `kit`, and its index in `modules` of the config, -1 for none. */
async function loadKit(kit: string, projectDir: string) {
  const config = await resolveGwenConfig(projectDir);
  const module = await importAsConfig(entryOf(kit, projectDir), projectDir);
  const isKit = (entry: unknown) =>
    (isGwenModuleCall(entry) || isGwenModuleBare(entry)) &&
    isGwenModuleBare(module) &&
    moduleValueName(entry) === moduleValueName(module);
  return { config, module, index: (config.modules ?? []).findIndex(isKit) };
}

const errorsOf = (read: ProjectInspection, isShown: (place: string) => boolean) =>
  read.issues.flatMap(({ path: at, expected, received }) =>
    isShown(at) ? `expected ${expected}, received ${received}` : [],
  );

/** The slots under `own`, the place of a module. */
function slotsIn(own: string, read: ProjectInspection): OptionalSlot[] {
  const top = `${own}${IN}`;
  return read.optionalSlots.flatMap(({ at: place, package: name, askedBy, state }) => {
    if (!place.startsWith(top)) return [];
    const isAsked = (each: PackageIssue) => each.package === name && each.askedBy === askedBy;
    const issue = state === "missing" ? read.packages.find(isAsked) : undefined;
    const failure = errorsOf(read, (each) => each === place)[0];
    const at = place.slice(top.length);
    const names = at.split(IN);
    const id = `${askedBy} ${names.at(-1)}`;
    const slot = { id, name: names.join("."), at, package: name, state, issue };
    return { ...slot, problem: issue ? describeIssue(issue) : failure };
  });
}

/** The file of the module of `kit`, found as an import of the game finds it. */
function entryOf(kit: string, projectDir: string): string {
  try {
    return resolveModuleEntry(projectDir, kit);
  } catch (error: unknown) {
    if (!(error instanceof SyntaxError)) throw error;
    // The error of JSON does not name the file.
    const which = `The nearest package.json of the game, or the one of ${kit}, is not JSON`;
    throw new Error(`${which}: ${error.message}`, { cause: error });
  }
}

/** The default export of `id`, read as the config reads its imports: a kit can be `.ts` files. */
function importAsConfig(id: string, projectDir: string): Promise<unknown> {
  const jiti = createJiti(path.join(projectDir, "gwen.config.ts"), { fsCache: false });
  return jiti.import(id, { default: true });
}

/** The slots of `paths` set to `false`, each one in the kit that holds it. */
function overridesFor(paths: readonly (readonly string[])[]): Overrides {
  const slots = new Set(paths.flatMap((path) => path.slice(0, 1)));
  return Object.fromEntries(
    [...slots].map((slot) => {
      const inner = paths.filter(([first]) => first === slot).map((path) => path.slice(1));
      const isLeft = inner.some((path) => path.length === 0);
      return [slot, isLeft ? false : { modules: overridesFor(inner) }];
    }),
  );
}

/** The options that leave out these slots, as code: `{ modules: { camera: false } }`. */
export function optionsWithout(slots: readonly OptionalSlot[]): string {
  const code = (modules: Overrides): string => {
    const entries = Object.entries(modules).map(
      ([slot, held]) => `${slotKey(slot)}: ${held ? code(held.modules) : "false"}`,
    );
    return `{ modules: { ${entries.join(", ")} } }`;
  };
  return slots.length === 0 ? "" : code(overridesFor(slots.map(({ at }) => at.split(IN))));
}
