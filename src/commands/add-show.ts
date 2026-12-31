/** What the command says of a kit: who brings a plugin, where its options go, and what it can do without. */

import fs from "node:fs/promises";
import path from "node:path";
import { loadRawGwenConfig, type GwenApp } from "@gwenjs/app/resolve";
import { isGwenModuleCall } from "@gwenjs/kit/module";
import { bringersOf, type Bringer, type Place } from "../core/brought-module.js";
import { neededBy, toInstall } from "../core/needed-packages.js";
import { peerFolder } from "../core/peer-packages.js";
import { optionsWithout, readBroughtSlots, type OptionalSlot } from "../core/optional-slots.js";
import { entryName } from "../utils/config-entry.js";
import { logger } from "../utils/logger.js";
import { installCommand } from "../utils/package-manager.js";
import { installedState, stop, type AddRequest } from "./add-request.js";
import { checkNames } from "./add-slots.js";

/** Names the packages that `module` works without, with the command that adds each one. */
export async function showOptional(
  { module, dev }: AddRequest,
  slots: readonly OptionalSlot[],
): Promise<void> {
  for (const issue of neededBy([module], process.cwd()).optional) {
    if (slots.some((slot) => slot.package === issue.package)) continue;
    const from = process.cwd();
    const folder = await peerFolder(issue.package, issue.problem.kind, from);
    const place = { cwd: folder ?? from, from, dev: dev || folder !== undefined };
    const command = await installCommand([toInstall(issue)], place);
    logger.info(`${module} works without ${issue.package}. To add it: ${command}`);
  }
}

/** Says who brings `plugin`, and where its options go. */
export async function showBringers(plugin: string, bringers: readonly Bringer[]): Promise<void> {
  const names = [...new Set(bringers.map(({ by }) => by))].join(", ");
  logger.success(`${plugin} is already in the game, brought by ${names}. The config is unchanged.`);
  await showPlaces(bringers.flatMap(({ place }) => place ?? []));
}

/** Shows the options to write in the config, in the call of the kit that takes them. */
async function showPlaces(places: readonly Place[]): Promise<void> {
  if (places.length === 0) return;
  const { config, configFile } = await loadRawGwenConfig(process.cwd());
  const text = await fs.readFile(path.resolve(configFile), "utf8");
  const lines = await Promise.all(
    places.map(async ({ kit, index, options }) => {
      const name = await entryName(text, index, isGwenModuleCall(config.modules?.[index]));
      return name === undefined ? `  ${options}  // for ${kit}` : `  ${name}(${options})`;
    }),
  );
  logger.info(
    `To set its options, write them in ${path.basename(configFile)}` +
      `${lines.length === 1 ? "" : ", in one of these places"}. ` +
      `Keep the options that are already there.\n\n${lines.join("\n")}\n`,
  );
}

/** Stops for slots that only the author can turn off, in a call of the config. Shows what to write. */
export async function stopToLeaveOut(
  why: string,
  slots: readonly OptionalSlot[],
  places: readonly Place[],
  state: string,
): Promise<never> {
  await showPlaces(places);
  const names = slots.map((slot) => slot.name).join(", ");
  return stop(`${why}. Leave out ${names} there, and run it again. ${state}`);
}

/** `--without` for a module that a kit brings: its slots are in the call of the kit of the config. */
export async function leaveOutInKit(
  request: AddRequest,
  modules: GwenApp["modules"],
): Promise<void> {
  const { module, without = [] } = request;
  const slots = await readBroughtSlots(module, process.cwd());
  checkNames(slots, new Set(slots.map(({ name }) => name)), request, installedState(request));
  const on = slots.filter(({ name, state }) => without.includes(name) && state !== "off");
  if (on.length === 0) return;
  const bringers = bringersOf(module, modules, optionsWithout(on));
  const places = bringers.flatMap(({ place }) => place ?? []);
  const kits = places.length > 0 ? places.map(({ kit }) => kit) : bringers.map(({ by }) => by);
  const why = `${[...new Set(kits)].join(", ")} brings ${module}`;
  await stopToLeaveOut(why, on, places, installedState(request));
}
