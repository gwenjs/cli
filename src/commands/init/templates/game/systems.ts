/**
 * Template factory for `src/systems/` in the scaffolded project.
 *
 * Returns the source code for all four systems of the Starfield Shooter
 * landing game as a map of filename → content.
 */

/** All system file contents indexed by their relative path under `src/systems/`. */
export interface SystemTemplates {
  "Movement.ts": string;
  "Input.ts"?: string;
  "Collision.ts": string;
  "Spawn.ts": string;
  "Render.ts": string;
}

/**
 * Returns the source code for every system in the landing game.
 *
 * @param options.input - Whether the game has an input module. Without it `Input.ts` is left out.
 * @returns An object mapping `src/systems/<file>` → TypeScript source string.
 */
export function systemsTemplate({ input = true }: { input?: boolean } = {}): SystemTemplates {
  return {
    "Movement.ts": movementSystem(),
    ...(input ? { "Input.ts": inputSystem() } : {}),
    "Collision.ts": collisionSystem(),
    "Spawn.ts": spawnSystem(),
    "Render.ts": renderSystem(),
  };
}

// ─── Movement system ──────────────────────────────────────────────────────────

function movementSystem(): string {
  return `/**
 * Movement system — advances all entities with Position + Velocity by dt.
 * It also counts the invincibility of the player down: this system is in every game,
 * with or without an input module.
 *
 * Bullets are destroyed when they leave the canvas.
 * Asteroids wrap around the left/right edges and are removed at the bottom.
 */
import { defineSystem, onUpdate, useQuery } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'
import { Position, Velocity, BulletTag, AsteroidTag, Score } from '../components/Game'

const CANVAS_W = 800
const CANVAS_H = 600

export const MovementSystem = defineSystem(function MovementSystem() {
  const engine = useEngine()
  const bullets = useQuery([Position, Velocity, BulletTag])
  const asteroids = useQuery([Position, Velocity, AsteroidTag])
  const players = useQuery([Score])

  onUpdate((dt) => {
    for (const chunk of players) {
      const score = chunk.get(Score)
      for (let row = 0; row < chunk.count; row += 1) {
        score.invincible[row] = Math.max(0, score.invincible[row] - dt)
      }
    }

    // Update phases walk a query by chunk and write the columns in place.
    // destroyEntity is queued by core and runs when the loop ends.
    for (const chunk of bullets) {
      const pos = chunk.get(Position)
      const vel = chunk.get(Velocity)
      const tag = chunk.get(BulletTag)

      for (let row = 0; row < chunk.count; row += 1) {
        const ny = pos.y[row] + vel.vy[row] * dt
        const remaining = tag.lifetime[row] - dt

        if (ny < -20 || remaining <= 0) {
          engine.destroyEntity(chunk.entityId(row))
          continue
        }

        pos.y[row] = ny
        tag.lifetime[row] = remaining
      }
    }

    for (const chunk of asteroids) {
      const pos = chunk.get(Position)
      const vel = chunk.get(Velocity)
      const tag = chunk.get(AsteroidTag)

      for (let row = 0; row < chunk.count; row += 1) {
        const radius = tag.radius[row]
        let nx = pos.x[row] + vel.vx[row] * dt
        const ny = pos.y[row] + vel.vy[row] * dt

        // Wrap horizontally
        if (nx < -radius) nx = CANVAS_W + radius
        else if (nx > CANVAS_W + radius) nx = -radius

        // Remove when below screen
        if (ny > CANVAS_H + radius + 10) {
          engine.destroyEntity(chunk.entityId(row))
          continue
        }

        pos.x[row] = nx
        pos.y[row] = ny
        tag.rotation[row] = (tag.rotation[row] + tag.rotSpeed[row] * dt) % (Math.PI * 2)
      }
    }
  })
})
`;
}

// ─── Input system ─────────────────────────────────────────────────────────────

function inputSystem(): string {
  return `/**
 * Input system — reads keyboard state to move the player ship and fire bullets.
 *
 * Controls:
 *   Arrow keys / WASD — move
 *   Space             — fire
 */
import { defineSystem, onUpdate, useQuery } from '@gwenjs/core/system'
import { useKeyboard, Keys } from '@gwenjs/input'
import { usePrefab } from '@gwenjs/core/actor'
import { BulletPrefab } from '../prefabs/Bullet'
import { Position, Velocity, Shooter, PlayerTag, Size } from '../components/Game'

const PLAYER_SPEED = 280
const CANVAS_W = 800
const CANVAS_H = 600

export const InputSystem = defineSystem(function InputSystem() {
  const bullet = usePrefab(BulletPrefab)
  const kb = useKeyboard()
  const players = useQuery([Position, Velocity, Shooter, PlayerTag, Size])

  onUpdate((dt) => {
    for (const chunk of players) {
      const pos = chunk.get(Position)
      const vel = chunk.get(Velocity)
      const shooter = chunk.get(Shooter)
      const size = chunk.get(Size)

      for (let row = 0; row < chunk.count; row += 1) {
        // Movement direction
        let vx = 0
        let vy = 0
        if (kb.isPressed(Keys.ArrowLeft) || kb.isPressed(Keys.A)) vx = -PLAYER_SPEED
        if (kb.isPressed(Keys.ArrowRight) || kb.isPressed(Keys.D)) vx = PLAYER_SPEED
        if (kb.isPressed(Keys.ArrowUp) || kb.isPressed(Keys.W)) vy = -PLAYER_SPEED
        if (kb.isPressed(Keys.ArrowDown) || kb.isPressed(Keys.S)) vy = PLAYER_SPEED

        // Clamp to canvas
        const hw = size.w[row] / 2
        const hh = size.h[row] / 2
        const nx = Math.max(hw, Math.min(CANVAS_W - hw, pos.x[row] + vx * dt))
        const ny = Math.max(hh, Math.min(CANVAS_H - hh, pos.y[row] + vy * dt))

        pos.x[row] = nx
        pos.y[row] = ny
        vel.vx[row] = vx
        vel.vy[row] = vy

        // Weapon cooldown
        const newTimer = shooter.timer[row] - dt
        // A press shorter than a step is never \`isPressed\`: \`isJustPressed\` sees it.
        const trigger = kb.isPressed(Keys.Space) || kb.isJustPressed(Keys.Space)
        const canFire = trigger && newTimer <= 0
        shooter.timer[row] = canFire ? shooter.cooldown[row] : Math.max(newTimer, -1)

        // spawn() is queued by core and runs when the loop ends.
        if (canFire) {
          bullet.spawn({ x: nx, y: ny - hh - 6 })
        }
      }
    }
  })
})
`;
}

// ─── Collision system ─────────────────────────────────────────────────────────

function collisionSystem(): string {
  return `/**
 * Collision system — AABB bullet × asteroid hit detection.
 *
 * When a bullet hits an asteroid both are destroyed and the score increments.
 * When an asteroid reaches the player ship (and the player is not invincible)
 * a life is lost.
 */
import { defineSystem, onUpdate, useQuery } from '@gwenjs/core/system'
import { useEngine } from '@gwenjs/core'
import type { EntityId } from '@gwenjs/core'
import { Position, Size, BulletTag, AsteroidTag, PlayerTag, Score } from '../components/Game'

function overlaps(
  ax: number, ay: number, aw: number, ah: number,
  bx: number, by: number, bw: number, bh: number,
): boolean {
  return (
    Math.abs(ax - bx) < (aw + bw) / 2 &&
    Math.abs(ay - by) < (ah + bh) / 2
  )
}

export const CollisionSystem = defineSystem(function CollisionSystem() {
  const engine = useEngine()
  const bullets = useQuery([Position, Size, BulletTag])
  const asteroids = useQuery([Position, AsteroidTag])
  const players = useQuery([Position, Size, PlayerTag, Score])

  onUpdate(() => {
    // destroyEntity is queued by core: an entity stays in its query until the loop ends,
    // so remember the ones already hit this frame.
    const destroyed = new Set<EntityId>()

    // Bullet × asteroid
    for (const bc of bullets) {
      const bp = bc.get(Position)
      const bs = bc.get(Size)

      for (let b = 0; b < bc.count; b += 1) {
        const bulletId = bc.entityId(b)
        if (destroyed.has(bulletId)) continue

        hit: for (const ac of asteroids) {
          const ap = ac.get(Position)
          const at = ac.get(AsteroidTag)

          for (let a = 0; a < ac.count; a += 1) {
            const asteroidId = ac.entityId(a)
            if (destroyed.has(asteroidId)) continue

            const diameter = at.radius[a] * 2
            if (overlaps(bp.x[b], bp.y[b], bs.w[b], bs.h[b], ap.x[a], ap.y[a], diameter, diameter)) {
              destroyed.add(bulletId)
              destroyed.add(asteroidId)
              engine.destroyEntity(bulletId)
              engine.destroyEntity(asteroidId)

              // Award points to the player
              for (const pc of players) {
                const score = pc.get(Score)
                for (let p = 0; p < pc.count; p += 1) score.value[p] += 10
              }
              break hit
            }
          }
        }
      }
    }

    // Player × asteroid
    for (const pc of players) {
      const pp = pc.get(Position)
      const ps = pc.get(Size)
      const score = pc.get(Score)

      for (let p = 0; p < pc.count; p += 1) {
        if (score.invincible[p] > 0) continue

        hit: for (const ac of asteroids) {
          const ap = ac.get(Position)
          const at = ac.get(AsteroidTag)

          for (let a = 0; a < ac.count; a += 1) {
            const asteroidId = ac.entityId(a)
            if (destroyed.has(asteroidId)) continue

            const diameter = at.radius[a] * 2
            if (overlaps(pp.x[p], pp.y[p], ps.w[p], ps.h[p], ap.x[a], ap.y[a], diameter, diameter)) {
              destroyed.add(asteroidId)
              engine.destroyEntity(asteroidId)
              score.lives[p] = Math.max(0, score.lives[p] - 1)
              score.invincible[p] = 2.5
              break hit
            }
          }
        }
      }
    }
  })
})
`;
}

// ─── Spawn system ─────────────────────────────────────────────────────────────

function spawnSystem(): string {
  return `/**
 * Spawn system — periodically creates asteroids at the top of the screen.
 *
 * Spawn rate scales gently with the player's score to increase difficulty
 * as the game progresses.
 */
import { defineSystem, onUpdate, useQuery } from '@gwenjs/core/system'
import { useActor } from '@gwenjs/core/actor'
import { AsteroidActor } from '../actors/Asteroid'
import { PlayerTag, Score } from '../components/Game'

const CANVAS_W = 800
const BASE_INTERVAL = 1.2   // seconds between spawns at score 0
const MIN_INTERVAL = 0.35   // hard floor regardless of score

export const SpawnSystem = defineSystem(function SpawnSystem() {
  const asteroid = useActor(AsteroidActor)
  const players = useQuery([PlayerTag, Score])

  let timer = BASE_INTERVAL

  onUpdate((dt) => {
    // Derive current score for difficulty scaling
    let score = 0
    for (const chunk of players) {
      const value = chunk.get(Score).value
      for (let row = 0; row < chunk.count; row += 1) score = value[row]
    }

    const interval = Math.max(MIN_INTERVAL, BASE_INTERVAL - score * 0.004)
    timer -= dt

    if (timer > 0) return
    timer = interval

    const radius = 16 + Math.random() * 22
    const x = radius + Math.random() * (CANVAS_W - radius * 2)
    const speedY = 60 + Math.random() * 80
    const speedX = (Math.random() - 0.5) * 60
    const rotSpeed = (Math.random() - 0.5) * 3

    asteroid.spawn({ x, y: -radius, radius, speedX, speedY, rotSpeed })
  })
})
`;
}

// ─── Render system ────────────────────────────────────────────────────────────

function renderSystem(): string {
  return `/**
 * Render system — updates the DOM each frame to reflect entity positions.
 *
 * Uses a simple HTML/CSS approach: a fixed-size container div with absolutely
 * positioned child elements for each entity type.
 *
 * Render order (back to front):
 *   1. Bullets
 *   2. Asteroids
 *   3. Player ship
 *   4. HUD (score, lives)
 */
import { defineSystem, onRender, useQuery } from '@gwenjs/core/system'
import { Position, Velocity, BulletTag, AsteroidTag, PlayerTag, Score } from '../components/Game'

const GAME_W = 800
const GAME_H = 600

// ─── DOM root ─────────────────────────────────────────────────────────────────

function getRoot(): HTMLElement {
  let root = document.getElementById('gwen-game-root')
  if (!root) {
    root = document.createElement('div')
    root.id = 'gwen-game-root'
    Object.assign(root.style, {
      position: 'relative',
      width: \`\${GAME_W}px\`,
      height: \`\${GAME_H}px\`,
      overflow: 'hidden',
      background: '#0a0a1a',
      margin: '0 auto',
      fontFamily: 'monospace',
    })
    document.body.appendChild(root)
  }
  return root
}

// ─── System ───────────────────────────────────────────────────────────────────

export const RenderSystem = defineSystem(function RenderSystem() {
  const playerEntities = useQuery([Position, Velocity, PlayerTag, Score])
  const bulletEntities = useQuery([Position, BulletTag])
  const asteroidEntities = useQuery([Position, AsteroidTag])

  onRender(() => {
    const root = getRoot()
    root.innerHTML = ''

    // Bullets
    for (const e of bulletEntities.each()) {
      const pos = e.get(Position)
      if (!pos) continue
      const el = document.createElement('div')
      Object.assign(el.style, {
        position: 'absolute',
        left: \`\${pos.x - 2}px\`,
        top: \`\${pos.y - 9}px\`,
        width: '4px',
        height: '18px',
        background: '#ffe600',
        borderRadius: '2px',
        boxShadow: '0 0 6px #ffe600',
      })
      root.appendChild(el)
    }

    // Asteroids
    for (const e of asteroidEntities.each()) {
      const pos = e.get(Position)
      const tag = e.get(AsteroidTag)
      if (!pos || !tag) continue
      const r = tag.radius
      const el = document.createElement('div')
      Object.assign(el.style, {
        position: 'absolute',
        left: \`\${pos.x - r}px\`,
        top: \`\${pos.y - r}px\`,
        width: \`\${r * 2}px\`,
        height: \`\${r * 2}px\`,
        background: '#8888aa',
        borderRadius: '40% 60% 55% 45%',
        boxShadow: '0 0 6px #aaaacc',
        transform: \`rotate(\${tag.rotation}rad)\`,
      })
      root.appendChild(el)
    }

    // Player + HUD
    for (const e of playerEntities.each()) {
      const pos = e.get(Position)
      const score = e.get(Score)
      if (!pos || !score) continue

      const alpha = score.invincible > 0 && Math.floor(Date.now() / 100) % 2 === 0 ? 0.35 : 1
      const ship = document.createElement('div')
      Object.assign(ship.style, {
        position: 'absolute',
        left: \`\${pos.x - 13}px\`,
        top: \`\${pos.y - 18}px\`,
        width: '26px',
        height: '32px',
        background: '#4fffb0',
        clipPath: 'polygon(50% 0%, 0% 100%, 50% 75%, 100% 100%)',
        boxShadow: '0 0 16px #4fffb0',
        opacity: String(alpha),
      })
      root.appendChild(ship)

      const hud = document.createElement('div')
      Object.assign(hud.style, {
        position: 'absolute',
        top: '8px',
        left: '0',
        width: '100%',
        display: 'flex',
        justifyContent: 'space-between',
        padding: '0 12px',
        boxSizing: 'border-box',
        color: '#e0e0ff',
        fontSize: '18px',
        fontWeight: 'bold',
        pointerEvents: 'none',
      })
      hud.innerHTML = \`<span>SCORE  \${score.value}</span><span style="color:#ff6688">\${'♥ '.repeat(Math.max(0, score.lives)).trim()}</span>\`
      root.appendChild(hud)

      if (score.lives <= 0) {
        const overlay = document.createElement('div')
        Object.assign(overlay.style, {
          position: 'absolute',
          inset: '0',
          background: 'rgba(0,0,0,0.6)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px',
        })
        overlay.innerHTML = \`
          <div style="font-size:48px;font-weight:bold;color:#ff4444">GAME OVER</div>
          <div style="font-size:22px;color:#e0e0ff">Final Score: \${score.value}</div>
          <div style="font-size:15px;color:#aaaacc">Reload to play again</div>
        \`
        root.appendChild(overlay)
      }
    }
  })
})
`;
}
