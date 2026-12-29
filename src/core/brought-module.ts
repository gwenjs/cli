/** Who already brings a plugin to the game, and the call where the author sets its options. */

import type { GwenApp } from "@gwenjs/app/resolve";
import { boundNames, moduleBindingName, moduleImports } from "../utils/module-value.js";

type Modules = GwenApp["modules"];

export interface Bringer {
  /** `meta.name` of the module that brings the plugin. */
  readonly by: string;
  /** What the author writes in the config. Absent when no entry of the config leads to the plugin. */
  readonly call?: string;
}

/**
 * The modules that bring `plugin`. Empty when none does, and when the game lists it too: its options
 * are then in its own entry.
 *
 * @param modules - From `GwenApp.modules`.
 * @param configText - The text of the config, for the name that the author gave to a kit.
 */
export function bringersOf(plugin: string, modules: Modules, configText: string): Bringer[] {
  if (modules.find(({ name }) => name === plugin)?.broughtBy === undefined) return [];
  return modules.flatMap(({ name: by, brings }) =>
    brings
      .filter(({ module }) => module === plugin)
      .map(({ at }) => {
        const place = placeOf(at, modules);
        return place === undefined ? { by } : { by, call: callOf(place, configText) };
      }),
  );
}

interface Place {
  /** The module that the config lists. */
  readonly kit: string;
  /** From the slot of that module to the one of the plugin. */
  readonly slots: readonly string[];
}

/** Reads the path of a slot, `modules.0.modules.<slot>`. A slot can have a dot in its name. */
function placeOf(at: string, modules: Modules): Place | undefined {
  for (const { name, brings } of modules) {
    const slot = brings.find((each) => each.at === at)?.slot;
    if (slot === undefined) continue;
    const parent = at.slice(0, -`.modules.${slot}`.length);
    if (/^modules\.\d+$/.test(parent)) return { kit: name, slots: [slot] };
    const above = placeOf(parent, modules);
    return above && { kit: above.kit, slots: [...above.slots, slot] };
  }
  return undefined;
}

function callOf({ kit, slots }: Place, configText: string): string {
  const imported = [...moduleImports(configText)].find(([, npm]) => npm === kit)?.[0];
  const binding = imported ?? moduleBindingName(kit, boundNames(configText));
  const options = slots.reduceRight((inner, slot) => {
    const key = /^[A-Za-z_$][\w$]*$/.test(slot) ? slot : JSON.stringify(slot);
    return `{ modules: { ${key}: ${inner} } }`;
  }, "{ /* options */ }");
  return `${binding}(${options})`;
}
