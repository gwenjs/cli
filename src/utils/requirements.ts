/**
 * Contract requirements of a registry module, read from the registry data only.
 *
 * A hard service is reported only when some registry entry provides it: a service no entry
 * provides (`layerManager`, `viewportManager`, `transform:2d`, ...) is owned by the framework,
 * which installs it at build time, so the CLI has nothing to propose. `requires.plugins` names
 * are runtime plugin names, never registry entries, and are ignored here.
 *
 * @module requirements
 */

import type { GwenModule } from "./module-registry.js";

/** A hard service of a module that no configured module provides. */
export interface UnmetService {
  /** Service key. */
  service: string;
  /** Registry entries that provide it (at least one). */
  providers: GwenModule[];
}

/** What a module still needs from the project, given the modules already configured. */
export interface Requirements {
  /** Hard services with at least one registry provider and none configured. */
  unmet: UnmetService[];
  /** Optional services no configured module provides but a registry entry does. */
  optional: UnmetService[];
}

/**
 * Compare the requirements of `target` with the modules of the project.
 *
 * @param target     - Registry entry whose `requires` is read.
 * @param configured - `npm` names of the modules in `gwen.config.ts`.
 * @param registry   - Active registry entries.
 */
export function analyseRequirements(
  target: GwenModule,
  configured: readonly string[],
  registry: readonly GwenModule[],
): Requirements {
  const provided = new Set(
    registry.filter((m) => configured.includes(m.npm)).flatMap((m) => m.provides ?? []),
  );
  const open = (keys: string[] | undefined): UnmetService[] =>
    (keys ?? [])
      .filter((service) => !provided.has(service))
      .map((service) => ({
        service,
        providers: registry.filter((m) => m.npm !== target.npm && m.provides?.includes(service)),
      }))
      .filter((u) => u.providers.length > 0);
  return { unmet: open(target.requires?.services), optional: open(target.requires?.optional) };
}
