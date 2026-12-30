/** The optional slots of a kit that `gwen add` adds, and the call that leaves some of them out. */

import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  GwenApp,
  resolveGwenConfig,
  resolveModuleEntry,
  type GwenModuleEntry,
  type PackageIssue,
} from "@gwenjs/app/resolve";
import { isGwenModuleBare, isGwenModuleCall, moduleValueName } from "@gwenjs/kit/module";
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
  const config = await resolveGwenConfig(projectDir);
  const module = await loadModule(kit, projectDir);
  if (!isGwenModuleBare(module)) return { slots: [], listedAt: undefined };
  const entries = config.modules ?? [];
  const isKit = (entry: unknown) =>
    (isGwenModuleCall(entry) || isGwenModuleBare(entry)) &&
    moduleValueName(entry) === moduleValueName(module);
  const index = entries.findIndex(isKit);
  const modules = overridesFor(left.map(({ at }) => at.split(IN)));
  const call: GwenModuleEntry = { kind: "gwen:module-call", module, options: undefined, modules };
  const extra = index === -1 ? [call] : [];
  const read = await new GwenApp().inspect(config, { root: projectDir, extra });
  const own = `modules.${index === -1 ? entries.length : index}`;
  const top = `${own}${IN}`;
  const errors = (isShown: (place: string) => boolean) =>
    read.issues.flatMap(({ path: at, expected, received }) =>
      isShown(at) ? `expected ${expected}, received ${received}` : [],
    );
  const slots = read.optionalSlots.flatMap(({ at: place, package: name, askedBy, state }) => {
    if (!place.startsWith(top)) return [];
    const isAsked = (each: PackageIssue) => each.package === name && each.askedBy === askedBy;
    const issue = state === "missing" ? read.packages.find(isAsked) : undefined;
    const failure = errors((each) => each === place)[0];
    const at = place.slice(top.length);
    const names = at.split(IN);
    const id = `${askedBy} ${names.at(-1)}`;
    const slot = { id, name: names.join("."), at, package: name, state, issue };
    return { ...slot, problem: issue ? describeIssue(issue) : failure };
  });
  const isUnread = read.modules.length === 0; // Modules bring each other.
  const found = slots.length > 0 ? [] : errors((each) => isUnread || each === own);
  if (found.length > 0) throw new Error(found.join("\n"));
  return { slots, listedAt: index === -1 ? undefined : index };
}

/** The module of `kit`, which is in the `node_modules` of `root` or of a folder above. */
async function loadModule(kit: string, root: string): Promise<unknown> {
  const isHere = existsSync(path.join(root, "node_modules", kit));
  if (!isHere && path.dirname(root) !== root) return loadModule(kit, path.dirname(root));
  const file = pathToFileURL(resolveModuleEntry(root, kit)).href;
  const { default: module }: { default?: unknown } = await import(file);
  return module;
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
