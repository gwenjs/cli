/** The modules that give the services that the new module needs. */

import { logger } from "../utils/logger.js";
import { ask } from "../utils/prompt.js";
import { readConfiguredModules } from "../utils/config-writer.js";
import type { GwenModule } from "../utils/module-registry.js";
import { analyseRequirements } from "../utils/requirements.js";

/**
 * Decide which provider packages to install next to `entry`, and tell the user about the rest.
 *
 * @param state - What is installed, to say when the user closes the question.
 * @returns The `npm` names to install in addition to the module (possibly none).
 */
export async function resolveProviders(
  entry: GwenModule | undefined,
  registry: GwenModule[],
  assumeYes: boolean,
  state: string,
): Promise<string[]> {
  if (!entry) return [];
  const { unmet, optional } = analyseRequirements(entry, await readConfiguredModules(), registry);

  if (optional.length > 0) {
    const keys = optional.map((u) => `${u.service} (${u.providers.map((p) => p.npm).join(", ")})`);
    logger.info(
      `[GWEN:add] ${entry.npm} works without these optional services: ${keys.join("; ")}. ` +
        `Run "gwen add <package>" to add one.`,
    );
  }

  const accepted: string[] = [];
  for (const { service, providers } of unmet) {
    const [only] = providers;
    if (providers.length !== 1 || only === undefined || only.type !== "official") {
      logger.warn(
        `[GWEN:add] ${entry.npm} requires service "${service}". Candidates: ` +
          `${providers.map((p) => p.npm).join(", ")}. Run "gwen add <package>" to pick one; ` +
          `nothing was installed for it.`,
      );
      continue;
    }
    if (accepted.includes(only.npm)) continue;
    if (assumeYes || (await confirmProvider(entry.npm, service, only.npm, state))) {
      accepted.push(only.npm);
    }
  }
  return accepted;
}

/** Ask the user; outside a terminal, say how to accept and answer no. */
async function confirmProvider(consumer: string, service: string, provider: string, state: string) {
  const question = `${consumer} requires service "${service}", provided by ${provider}. Install it?`;
  if (!process.stdin.isTTY) {
    logger.warn(`[GWEN:add] ${question} Not asked outside a terminal: re-run with --yes.`);
    return false;
  }
  return (await ask(question, { type: "confirm" }, `[GWEN:add] ${state}`)) === true;
}
