/** The optional slots of a kit in `gwen add`: the question, and what it says. */

import { resolveGwenConfig, type PackageIssue } from "@gwenjs/app/resolve";
import { neededBy } from "../core/needed-packages.js";
import { isWithin, readSlots, type KitSlots, type OptionalSlot } from "../core/optional-slots.js";
import { parseError } from "../core/types/guards.js";
import { logger } from "../utils/logger.js";
import { ask } from "../utils/prompt.js";
import { isOwn } from "./add-game.js";
import { again, installedState, stop, type AddRequest } from "./add-request.js";

const STATES = { on: ", installed", off: ", off", missing: "" } as const;
const listSlots = (slots: readonly OptionalSlot[]) =>
  slots.map((slot) => `  ${slot.name} (${slot.package}${STATES[slot.state]})`).join("\n");

const listProblems = (slots: readonly OptionalSlot[]) =>
  slots.map((slot) => `  ${slot.name}: ${slot.problem}`).join("\n");

const last = (name: string) => name.split(".").at(-1);

/** The names of `--without`. Undefined when it is not there. */
export function readWithout(value: string | undefined, rawArgs: readonly string[]) {
  if (value === undefined) return undefined;
  const names = value.split(",").flatMap((name) => name.trim() || []);
  const given = rawArgs.filter((arg) => /^--without(=|$)/.test(arg));
  const isName = (name: string) => !name.startsWith("-"); // `--without --yes` has no name.
  if (names.length > 0 && names.every(isName) && given.length === 1) return names;
  return stop("Give --without once, with the names: --without camera,sound");
}

/** Which of these slots, that `--without` does not name, the game takes. With no terminal and no option, nothing is chosen. */
async function chooseSlots(
  slots: readonly OptionalSlot[],
  request: AddRequest,
  state: string,
): Promise<readonly OptionalSlot[]> {
  const { module, yes, without } = request;
  if (yes || without !== undefined) return slots;
  const names = slots.map(({ name }) => name);
  if (!process.stdin.isTTY) {
    stop(
      `${module} has optional packages, and there is no terminal to ask which ones to add:\n` +
        `${listSlots(slots)}\n${state}\nTo take them all, run ${again(request, "--yes")}. To leave ` +
        `some out, name them: ${again(request, `--without ${names.join(",")}`)}.`,
    );
  }
  const options = slots.map(({ name, package: from }) => ({
    value: name,
    label: `${name} (${from})`,
  }));
  const answer = await ask(
    `Which optional packages of ${module}?`,
    { type: "multiselect", required: false, options, initial: names },
    `[GWEN:add] ${state}`,
  );
  if (!Array.isArray(answer)) stop(state);
  return slots.filter(({ name }) => answer.includes(name));
}

/** Stops for a name of `--without` that is not in `seen`. A slot that is not loaded can hold more. */
export function checkNames(
  slots: readonly OptionalSlot[],
  seen: ReadonlySet<string>,
  request: AddRequest,
  state: string,
): void {
  const { module, without = [] } = request;
  const isKnown = (name: string) =>
    seen.has(name) || slots.some((own) => own.state !== "on" && name.startsWith(`${own.name}.`));
  for (const name of without.filter((each) => !seen.has(each))) {
    const off = slots.find((own) => own.state === "off" && name.startsWith(`${own.name}.`));
    const other = slots.find((own) => own.state !== "off" && last(own.name) === last(name));
    if (off && other)
      stop(
        `"${name}" is in ${off.name}, which is left out: its slots are not read. Name ${other.name} ` +
          `if it is the same one. If not, take "${name}" out of --without.\n${state}`,
      );
  }
  const unknown = without.find((name) => !isKnown(name));
  if (unknown === undefined) return;
  const holder = slots.find((slot) => slot.problem && unknown.startsWith(`${slot.name}.`));
  if (holder)
    stop(`"${unknown}" is not read, as ${holder.name} fails: ${holder.problem}\n${state}`);
  const rest = slots.length === 0 ? ", which has none." : `. They are:\n${listSlots(slots)}`;
  stop(`"${unknown}" is not an optional slot of ${module}${rest}\n${state}`);
}

const isConfigSound = () =>
  resolveGwenConfig(process.cwd()).then(
    () => true,
    () => false,
  );

/** {@link readSlots}, and what to do when the config or the kit does not load. */
async function slotsOf(
  request: AddRequest,
  left: readonly OptionalSlot[],
  state: string,
): Promise<KitSlots> {
  const { module, without } = request;
  try {
    return await readSlots(module, process.cwd(), left);
  } catch (error: unknown) {
    const isHere = await isOwn(module);
    if (isHere && (await isConfigSound())) {
      // gwen does not list what this copy needs. Node says on more lines who asked for a module.
      const [what = ""] = parseError(error).split("\nRequire stack:");
      const advice = /Cannot find (module|package)/.test(what)
        ? `\nThis is the repository of ${module}: install first what it always needs.`
        : "";
      return stop(`The optional packages of ${module} are not read: ${what}${advice}\n${state}`);
    }
    // No optional package is missing: there is nothing to choose.
    if (without === undefined && neededBy([module], process.cwd()).optional.length === 0) {
      if (isHere) {
        logger.warn(
          `[GWEN:add] The config does not load, so the optional packages of ${module} are not read. ` +
            `Repair the config, then run the command again.`,
        );
      }
      return { slots: [], listedAt: undefined };
    }
    return stop(`The optional packages of ${module} are not read: ${parseError(error)}\n${state}`);
  }
}

/**
 * Asks which optional slots of the module to add, and installs their packages. Each turn does one
 * thing, then reads the slots again: an answer or an install can show the slots of another kit, and can
 * move the slots that are there. An answer is for the `id` of a slot, which does not move.
 *
 * When the config has the kit already, its call is the text of the author: a slot that is on stays on,
 * unless `--without` names it, and nothing turns off a slot that is left out.
 *
 * @param modules - What is installed.
 * @param install - Installs these packages, and gives all that is installed.
 * @returns `left`: the slots that the author leaves out and that the config does not turn off yet.
 * `slots`: all of them.
 */
export async function addSlots(
  modules: readonly string[],
  request: AddRequest,
  install: (
    issues: readonly PackageIssue[],
    installed: readonly string[],
    request: AddRequest,
  ) => Promise<readonly string[]>,
) {
  const seen = new Set<string>();
  const taken = new Set<string>();
  const refused = new Set<string>();
  const tried = new Set<string>();
  const readings = new Set<string>();
  let left: readonly OptionalSlot[] = [];
  let installed = modules;
  for (;;) {
    const state = installedState(request);
    const isAnswered = taken.size + refused.size > 0;
    const without = isAnswered ? left.map((slot) => slot.name) : undefined;
    const answered = { ...request, without: request.without ?? without };
    const { slots: all, listedAt } = await slotsOf(answered, left, state);
    const isInConfig = listedAt !== undefined;
    for (const { id, name } of all) {
      seen.add(name);
      // Also when it was taken: an install can give it this name.
      if (request.without?.includes(name)) refused.add(id);
    }

    const isIn = (slot: OptionalSlot, holder: OptionalSlot) =>
      slot !== holder && refused.has(holder.id) && isWithin(slot, holder);
    const slots = isInConfig ? all.filter((slot) => !all.some((each) => isIn(slot, each))) : all;
    const out = slots.filter(({ id }) => refused.has(id));
    const places = out.map(({ at }) => at).join();
    const isMoved = places !== left.map(({ at }) => at).join();
    const stuck = out.find((slot) => (isMoved ? readings.has(places) : slot.state !== "off"));
    if (stuck && !isInConfig)
      stop(`gwen does not turn off ${stuck.name}, which is left out.\n${state}`);
    if (isMoved) {
      readings.add(places);
      left = out;
      continue;
    }

    const asked = slots.filter(
      ({ id, state: is }) =>
        is !== "off" && !(isInConfig && is === "on") && !taken.has(id) && !refused.has(id),
    );
    if (asked.length > 0) {
      const answer = await chooseSlots(asked, request, state);
      const no = asked.filter((slot) => !answer.includes(slot));
      for (const { id } of no) refused.add(id);
      // A slot in a kit that is refused has no answer: that kit can come by another way.
      const yes = answer.filter((slot) => !no.some((each) => isWithin(slot, each)));
      for (const { id } of yes) taken.add(id);
      continue;
    }

    // In a call that the author has to change first, a slot of `held` can get another name.
    const held = all.filter((slot) => !slots.includes(slot)).map(({ name }) => last(name));
    const known = request.without?.filter((name) => held.includes(last(name))) ?? [];
    checkNames(slots, new Set([...seen, ...known]), request, state);
    const chosen = slots.filter(({ id }) => taken.has(id));
    const lost = chosen.filter((slot) => slot.problem && (!slot.issue || tried.has(slot.id)));
    if (lost.length > 0) stop(`These optional slots do not load:\n${listProblems(lost)}\n${state}`);

    const absent = chosen.filter((slot) => slot.issue);
    if (absent.length === 0) {
      return { left: out.filter((slot) => !isInConfig || slot.state !== "off"), slots };
    }
    // First the kits that can show a name of `--without`: it can be a slot that has another name now.
    const unseen = request.without?.filter((name) => !seen.has(name)) ?? [];
    const kits = absent.filter((slot) => unseen.some((name) => name.startsWith(`${slot.name}.`)));
    const missing = kits.length > 0 ? kits : absent;
    for (const { id } of missing) tried.add(id);
    installed = await install(
      missing.flatMap(({ issue }) => issue ?? []),
      installed,
      answered,
    );
  }
}
