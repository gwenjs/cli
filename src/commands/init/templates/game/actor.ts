/**
 * Template factories for actor source files in the scaffolded game project.
 */

/**
 * Returns the `src/actors/Player.ts` source.
 *
 * @returns The TypeScript source string (with trailing newline).
 */
export function playerActorTemplate(): string {
  return `import { defineActor } from '@gwenjs/core/actor'
import { PlayerPrefab } from '../prefabs/Player'

/**
 * The player ship actor — a singleton instance managed by the engine.
 *
 * Spawn once per scene with \`useActor(PlayerActor).spawnOnce({ x, y })\`.
 * The prefab writes Position from the spawn props, so the factory has nothing to set up.
 */
export const PlayerActor = defineActor(PlayerPrefab, () => ({}))
`;
}

/**
 * Returns the `src/actors/Asteroid.ts` source.
 *
 * @returns The TypeScript source string (with trailing newline).
 */
export function asteroidActorTemplate(): string {
  return `import { defineActor } from '@gwenjs/core/actor'
import { AsteroidPrefab } from '../prefabs/Asteroid'

/**
 * Asteroid actor — spawned repeatedly by SpawnSystem.
 *
 * Spawn with \`useActor(AsteroidActor).spawn({ x, y, radius, speedX, speedY, rotSpeed })\`.
 * Each call creates an independent entity that falls down the screen.
 * The prefab writes the spawn props into its components.
 */
export const AsteroidActor = defineActor(AsteroidPrefab, () => ({}))
`;
}
