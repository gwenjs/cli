/**
 * Template factories for `src/scenes/` in the scaffolded project.
 *
 * Three scenes show the navigation of `useScenes()`: the menu enters the game with `push`, the
 * game opens the pause overlay with `push`, the pause closes with `back()`.
 */

/**
 * Returns the `src/scenes/GameScene.ts` source for the landing game.
 *
 * @param options.input - Whether the game has an input module. Without it `InputSystem` and the
 *   pause key are left out.
 * @returns The TypeScript source string (with trailing newline).
 */
export function sceneTemplate({ input = true }: { input?: boolean } = {}): string {
  return `/**
 * Main game scene — Starfield Shooter.
 *
 * Declares the systems that run while the scene is active and spawns the player ship on entry.${input ? "\n * Escape opens the pause scene on top of the game." : ""}
 */
import { defineScene, onEnter${input ? ", useScenes" : ""}, useSystem } from '@gwenjs/core/scene'
import { useEngine } from '@gwenjs/core'
import { useActor } from '@gwenjs/core/actor'
${input ? "import { onUpdate } from '@gwenjs/core/system'\nimport { useKeyboard, Keys } from '@gwenjs/input'\n" : ""}import { MovementSystem } from '../systems/Movement'
${input ? "import { InputSystem } from '../systems/Input'\n" : ""}import { CollisionSystem } from '../systems/Collision'
import { SpawnSystem } from '../systems/Spawn'
import { RenderSystem } from '../systems/Render'
import { PlayerActor } from '../actors/Player'
import { AsteroidActor } from '../actors/Asteroid'

const CANVAS_W = 800
const CANVAS_H = 600

export const GameScene = defineScene('Game', () => {
${input ? "  useSystem(InputSystem())\n" : ""}  useSystem(MovementSystem())
  useSystem(CollisionSystem())
  useSystem(SpawnSystem())
  useSystem(RenderSystem())

  // Install the actors, then spawn the player ship once at the bottom-centre of the canvas.
  // engine.use() skips an actor already installed, so entering the scene again is safe.
  const engine = useEngine()
  const player = useActor(PlayerActor)
  onEnter(async () => {
    await engine.use(PlayerActor.plugin)
    await engine.use(AsteroidActor.plugin)
    player.spawnOnce({ x: CANVAS_W / 2, y: CANVAS_H - 70 })
  })
${
  input
    ? `
  // The pause key: the pause scene opens on top and the game stops updating under it.
  const keyboard = useKeyboard()
  const scenes = useScenes()
  onUpdate(() => {
    if (keyboard.isJustPressed(Keys.Escape)) void scenes.push('Pause')
  })
`
    : ""
}})
`;
}

/**
 * Returns the `src/scenes/MenuScene.ts` source: the first scene, with a start button.
 *
 * @returns The TypeScript source string (with trailing newline).
 */
export function menuSceneTemplate(): string {
  return `/**
 * Menu scene — the first scene of the game (\`mainScene\` in gwen.config.ts).
 *
 * The start button enters the game with \`push\`: the menu stays in the history.
 */
import { defineScene, onEnter, onExit, useScenes } from '@gwenjs/core/scene'

export const MenuScene = defineScene('Menu', () => {
  const scenes = useScenes()
  const start = document.createElement('button')
  start.id = 'gwen-start'
  start.textContent = 'START'
  Object.assign(start.style, {
    position: 'fixed',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    padding: '12px 32px',
    fontSize: '24px',
  })
  start.onclick = () => void scenes.push('Game')

  onEnter(() => {
    document.body.appendChild(start)
  })
  onExit(() => {
    start.remove()
  })
})
`;
}

/**
 * Returns the `src/scenes/PauseScene.ts` source: a modal overlay closed by the pause key.
 *
 * @returns The TypeScript source string (with trailing newline).
 */
export function pauseSceneTemplate(): string {
  return `/**
 * Pause scene — a modal overlay on top of the game.
 *
 * The game under it stops updating. Escape closes it with \`back()\` and the game goes on.
 */
import { defineScene, onEnter, onExit, useScenes } from '@gwenjs/core/scene'
import { onUpdate } from '@gwenjs/core/system'
import { useKeyboard, Keys } from '@gwenjs/input'

export const PauseScene = defineScene(
  'Pause',
  () => {
    const keyboard = useKeyboard()
    const scenes = useScenes()
    const label = document.createElement('div')
    label.textContent = 'PAUSED — press Escape to resume'
    Object.assign(label.style, {
      position: 'fixed',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(0,0,0,0.6)',
      color: '#e0e0ff',
      fontSize: '32px',
    })

    onEnter(() => {
      document.body.appendChild(label)
    })
    onExit(() => {
      label.remove()
    })
    onUpdate(() => {
      if (keyboard.isJustPressed(Keys.Escape)) void scenes.back()
    })
  },
  { overlay: 'modal' },
)
`;
}
