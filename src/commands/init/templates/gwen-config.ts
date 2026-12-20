/**
 * Template factory for the scaffolded project's `gwen.config.ts`.
 *
 * Generates a minimal but functional engine configuration:
 * - `mainScene` is the menu: the scanner finds scenes in file order, `GameScene.ts` first.
 * - The modules of the chosen registry preset, plus any the user selected, are registered.
 */

import { moduleBindingName, moduleImportPath } from "../../../utils/module-value.js";

/**
 * Returns the `gwen.config.ts` content for a newly scaffolded GWEN project. Each module is an
 * import of its `./module` export, called in `modules`.
 *
 * @param modules - Package names of the modules to register: the preset's modules and the
 *   user's selection (e.g. `['@gwenjs/physics2d', '@gwenjs/audio']`).
 * @returns The TypeScript source string (with trailing newline).
 */
export function gwenConfigTemplate(modules: string[] = []): string {
  const taken = new Set(["defineConfig"]);
  const bindings = modules.map((npm) => {
    const binding = moduleBindingName(npm, taken);
    taken.add(binding);
    return { npm, binding };
  });
  const imports = bindings
    .map(({ npm, binding }) => `\nimport ${binding} from '${moduleImportPath(npm)}'`)
    .join("");
  const modulesBlock = bindings.map(({ binding }) => `\n    ${binding}(),`).join("");

  return `import { defineConfig } from '@gwenjs/app'${imports}

export default defineConfig({
  engine: { maxEntities: 2_000, targetFPS: 60 },
  mainScene: 'Menu',
  modules: [${modulesBlock}
  ],
})
`;
}
