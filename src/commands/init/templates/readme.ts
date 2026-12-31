import { DEFAULT_PORT_DEV } from "../../../utils/constants.js";

/**
 * Template factory for the scaffolded project's `README.md`.
 *
 * Generates a friendly quick-start guide with controls, available commands,
 * and a brief description of the landing game starter.
 */

/**
 * Returns the `README.md` content for a newly scaffolded GWEN project.
 *
 * @param name - The project name used as the README title.
 * @param options.input - Whether the game has an input module. Without it the controls are left out.
 * @returns The Markdown string (with trailing newline).
 */
export function readmeTemplate(name: string, { input = true }: { input?: boolean } = {}): string {
  const controls = input
    ? `## Controls

| Key | Action |
|-----|--------|
| **Arrow keys** / **WASD** | Move ship |
| **Space** | Fire |
| **Escape** | Pause / resume |

`
    : "";
  const inputLine = input ? "│   ├── Input.ts         # Player input → velocity + shooting\n" : "";
  return `# ${name}

A game built with the [GWEN Engine](https://github.com/gwenjs/gwen) — a hybrid Rust/WASM + TypeScript 2D/3D web game engine.

## Getting started

You need Node.js 22 (≥ 22.18.0) or Node.js ≥ 24.3.0.

\`\`\`bash
pnpm install
pnpm dev
\`\`\`

Open **http://localhost:${DEFAULT_PORT_DEV}**. A menu with a START button comes first: press it to play the **Starfield Shooter** landing game.

${controls}## Commands

| Command | Description |
|---------|-------------|
| \`pnpm dev\` | Start dev server with hot-reload |
| \`pnpm build\` | Production build |
| \`pnpm lint\` | Run oxlint on \`src/\` |
| \`pnpm lint:fix\` | Auto-fix lint issues |
| \`pnpm format\` | Format with oxfmt |
| \`pnpm format:check\` | Check formatting without writing |
| \`pnpm typecheck\` | TypeScript type check (no emit) |

## Project structure

\`\`\`
src/
├── components/
│   └── Game.ts          # ECS component definitions
├── prefabs/             # Component layouts; init writes Position from the spawn props
├── actors/              # The player ship and the asteroids
├── systems/
│   ├── Movement.ts      # Entity movement (Position += Velocity × dt)
${inputLine}│   ├── Collision.ts     # Bullet × asteroid AABB hit detection
│   ├── Spawn.ts         # Periodic asteroid spawner
│   └── Render.ts        # Draws every entity from its Position
└── scenes/              # ${input ? "Menu, Game and the pause overlay" : "Menu and Game"}
gwen.config.ts           # Engine configuration (renderer, plugins, modules)
\`\`\`

## Adding features

Extend the game by adding modules in \`gwen.config.ts\`:

\`\`\`typescript
// gwen.config.ts
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [
    physics2d(),   // Rapier 2D physics
  ],
  // ...
})
\`\`\`

Then install:

\`\`\`bash
pnpm add @gwenjs/physics2d
\`\`\`

## Learn more

- [GWEN documentation](https://gwenjs.dev)
- [ECS guide](https://gwenjs.dev/docs/ecs)
- [Plugin authoring](https://gwenjs.dev/docs/plugins)
`;
}
