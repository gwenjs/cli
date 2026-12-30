/** The optional slots of a kit that `gwen add` adds, and the call that leaves some of them out. */

import type { PackageIssue } from "@gwenjs/app/resolve";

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

export const isWithin = (_slot: OptionalSlot, _other: OptionalSlot) => false;

export async function readSlots(
  _kit: string,
  _projectDir: string,
  _left: readonly OptionalSlot[],
): Promise<KitSlots> {
  return { slots: [], listedAt: undefined };
}

export const optionsWithout = (_slots: readonly OptionalSlot[]) => "";
