/**
 * Template factory for the scaffolded project's `gwen.config.ts`.
 *
 * Generates a minimal but functional engine configuration:
 * - `mainScene` is the menu: the scanner finds scenes in file order, `GameScene.ts` first.
 * - The modules of the chosen registry preset, plus any the user selected, are registered.
 */

/**
 * Returns the `gwen.config.ts` content for a newly scaffolded GWEN project.
 *
 * @param modules - Module identifiers to register: the preset's modules and the
 *   user's selection (e.g. `['@gwenjs/physics2d', '@gwenjs/audio']`).
 * @returns The TypeScript source string (with trailing newline).
 */
export function gwenConfigTemplate(modules: string[] = []): string {
  const modulesBlock = modules.map((m) => `\n    '${m}',`).join("");

  return `import { defineConfig } from '@gwenjs/app'

export default defineConfig({
  engine: { maxEntities: 2_000, targetFPS: 60 },
  mainScene: 'Menu',
  modules: [${modulesBlock}
  ],
})
`;
}
