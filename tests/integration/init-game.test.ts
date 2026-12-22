// @vitest-environment happy-dom
/**
 * The game written by `gwen init` runs on the chunk core.
 *
 * The project is scaffolded by the real command (`tests/generated-game.ts`) and its systems run on a
 * real engine with the real `@gwenjs/input`. Nothing from `@gwenjs/*` is mocked or aliased.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Project } from "ts-morph";
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type {
  ComponentDefinition,
  ComponentSchema,
  EntityId,
  GwenEngine,
  GwenPlugin,
} from "@gwenjs/core";
import { InputPlugin } from "@gwenjs/input";
import { build } from "../../src/index.js";
import { generateGame, type GeneratedGame } from "../generated-game.js";

type Def = ComponentDefinition<ComponentSchema>;
type Components = Record<
  | "Position"
  | "Velocity"
  | "Size"
  | "PlayerTag"
  | "Shooter"
  | "AsteroidTag"
  | "BulletTag"
  | "Score",
  Def
>;
type Data = Record<string, number | boolean>;
type SystemName = "Movement" | "Input" | "Collision" | "Spawn" | "Render";

const FIVE: SystemName[] = ["Movement", "Input", "Collision", "Spawn", "Render"];
const DT = 1 / 64; // exact in binary: no rounding between the f32 columns and the f64 dt

const games: GeneratedGame[] = [];
const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const key of ["Space", "ArrowLeft"]) {
    window.dispatchEvent(new KeyboardEvent("keyup", { code: key }));
  }
  document.body.innerHTML = "";
  while (engines.length > 0) await engines.pop()?.stop();
  while (games.length > 0) await games.pop()?.dispose();
});

interface Rig {
  engine: GwenEngine;
  c: Components;
  /** Every event of the engine error bus, in order. */
  events: { level: string; code: string; message: string }[];
  put(parts: [Def, Data][]): EntityId;
  count(def: Def): number;
  read(id: EntityId, def: Def): Record<string, number>;
}

async function boot(
  systems: SystemName[],
  { input = true, maxDeltaSeconds }: { input?: boolean; maxDeltaSeconds?: number } = {},
): Promise<Rig> {
  const game = await generateGame({ input });
  games.push(game);
  const c = await game.load<Components>("components/Game.ts");
  const engine = await createEngine({ maxEntities: 200, maxDeltaSeconds });
  engines.push(engine);
  const events: Rig["events"] = [];
  engine.errors.on((e) => events.push({ level: e.level, code: e.code, message: e.message }));
  if (input) await engine.use(InputPlugin());
  for (const name of systems) {
    if (name === "Input" && !input) continue;
    if (name === "Spawn") {
      // The scene installs the actors a system uses; here the test does it.
      const actors = await game.load<{ AsteroidActor: { plugin: GwenPlugin } }>(
        "actors/Asteroid.ts",
      );
      await engine.use(actors.AsteroidActor.plugin);
    }
    const mod = await game.load<Record<string, () => GwenPlugin>>(`systems/${name}.ts`);
    await engine.use((mod[`${name}System`] as () => GwenPlugin)());
  }
  return {
    engine,
    c,
    events,
    put(parts) {
      const id = engine.createEntity();
      for (const [def, data] of parts) engine.addComponent(id, def, data);
      return id;
    },
    count: (def) => engine.createQuery([def]).count,
    read: (id, def) => engine.getComponent(id, def) as unknown as Record<string, number>,
  };
}

const bullet = (r: Rig, x: number, y: number, vy: number, lifetime = 2.5) =>
  r.put([
    [r.c.Position, { x, y }],
    [r.c.Velocity, { vx: 0, vy }],
    [r.c.BulletTag, { lifetime }],
    [r.c.Size, { w: 4, h: 14 }],
  ]);

const asteroid = (r: Rig, x: number, y: number, o: { vy?: number; radius?: number } = {}) =>
  r.put([
    [r.c.Position, { x, y }],
    [r.c.Velocity, { vx: 0, vy: o.vy ?? 0 }],
    [r.c.AsteroidTag, { radius: o.radius ?? 20, rotation: 0, rotSpeed: 1 }],
  ]);

const player = (r: Rig, x: number, y: number, o: { invincible?: number; timer?: number } = {}) =>
  r.put([
    [r.c.Position, { x, y }],
    [r.c.Velocity, { vx: 0, vy: 0 }],
    [r.c.Size, { w: 28, h: 28 }],
    [r.c.Shooter, { cooldown: 0.25, timer: o.timer ?? 0 }],
    [r.c.PlayerTag, { active: true }],
    [r.c.Score, { value: 0, lives: 3, invincible: o.invincible ?? 0 }],
  ]);

const press = (code: string) => window.dispatchEvent(new KeyboardEvent("keydown", { code }));

// ─── Typecheck ────────────────────────────────────────────────────────────────

describe("the generated project", () => {
  async function diagnostics(input: boolean): Promise<string[]> {
    const game = await generateGame({ input });
    games.push(game);
    const project = new Project({ tsConfigFilePath: path.join(game.dir, "tsconfig.json") });
    return project.getPreEmitDiagnostics().map((d) => {
      const file = d.getSourceFile();
      const where = file
        ? `${path.relative(game.dir, file.getFilePath())}:${d.getLineNumber()}`
        : "";
      return `TS${d.getCode()} ${where}`.trim();
    });
  }

  it("typechecks against the stack core with 0 diagnostics", { timeout: 120_000 }, async () => {
    expect(await diagnostics(true)).toEqual([]);
  });

  it("typechecks without the input module with 0 diagnostics", { timeout: 120_000 }, async () => {
    expect(await diagnostics(false)).toEqual([]);
  });

  it.each([true, false])(
    "builds with the real build() (input: %s)",
    { timeout: 120_000 },
    async (input) => {
      const game = await generateGame({ input });
      games.push(game);
      // An installed project: its node_modules are the cli ones, where the stack is installed.
      await fs.symlink(
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../node_modules"),
        path.join(game.dir, "node_modules"),
        "dir",
      );
      const result = await build({ projectDir: game.dir });
      expect({ success: result.success, errors: result.errors }).toEqual({
        success: true,
        errors: [],
      });
    },
  );
});

// ─── Movement ─────────────────────────────────────────────────────────────────

describe("generated MovementSystem", () => {
  it("moves a bullet by vy*dt and destroys it past the top edge", async () => {
    const r = await boot(["Movement"]);
    const moving = bullet(r, 100, 300, -500);
    const past = bullet(r, 200, -20.01, 0);
    await r.engine.advance(1 / 60);
    expect(r.read(moving, r.c.Position).y).toBeCloseTo(300 - 500 / 60, 3);
    expect(r.engine.isAlive(moving)).toBe(true);
    expect(r.engine.isAlive(past)).toBe(false);
  });

  it("keeps a bullet on the top edge and burns its lifetime by dt", async () => {
    const r = await boot(["Movement"]);
    const edge = bullet(r, 100, -20, 0, 1);
    await r.engine.advance(DT);
    expect(r.engine.isAlive(edge)).toBe(true);
    expect(r.read(edge, r.c.BulletTag).lifetime).toBeCloseTo(1 - DT, 5);
  });

  it("destroys a bullet whose lifetime is exactly dt, not one whose lifetime is above", async () => {
    const r = await boot(["Movement"]);
    const spent = bullet(r, 100, 300, 0, DT);
    const alive = bullet(r, 200, 300, 0, DT * 1.5);
    await r.engine.advance(DT);
    expect([r.engine.isAlive(spent), r.engine.isAlive(alive)]).toEqual([false, true]);
  });

  it("moves an asteroid and destroys it only below the screen", async () => {
    const r = await boot(["Movement"]);
    const falling = asteroid(r, 100, 100, { vy: 64 });
    const edge = asteroid(r, 200, 630, { radius: 20 });
    const gone = asteroid(r, 300, 630.01, { radius: 20 });
    await r.engine.advance(DT);
    expect(r.read(falling, r.c.Position).y).toBeCloseTo(101, 3);
    expect(r.read(falling, r.c.AsteroidTag).rotation).toBeCloseTo(DT, 5);
    expect([r.engine.isAlive(edge), r.engine.isAlive(gone)]).toEqual([true, false]);
  });
});

// ─── Collision ────────────────────────────────────────────────────────────────

describe("generated CollisionSystem", () => {
  it("destroys an overlapping bullet and asteroid and adds 10 to Score", async () => {
    const r = await boot(["Collision"]);
    const p = player(r, 400, 550);
    const b = bullet(r, 100, 100, 0);
    const a = asteroid(r, 100, 100);
    const apart = [bullet(r, 600, 100, 0), asteroid(r, 700, 100)];
    await r.engine.advance(DT);
    expect([r.engine.isAlive(b), r.engine.isAlive(a)]).toEqual([false, false]);
    expect(apart.map((id) => r.engine.isAlive(id))).toEqual([true, true]);
    expect(r.read(p, r.c.Score).value).toBe(10);
  });

  it("gives one award and destroys one asteroid when two asteroids cover one bullet", async () => {
    const r = await boot(["Collision"]);
    const p = player(r, 400, 550);
    bullet(r, 100, 100, 0);
    asteroid(r, 100, 100);
    asteroid(r, 100, 100);
    await r.engine.advance(DT);
    expect(r.read(p, r.c.Score).value).toBe(10);
    expect(r.count(r.c.AsteroidTag)).toBe(1);
  });

  it("gives one award and keeps one bullet when two bullets reach the same asteroid", async () => {
    const r = await boot(["Collision"]);
    const p = player(r, 400, 550);
    bullet(r, 100, 100, 0);
    bullet(r, 100, 100, 0);
    const a = asteroid(r, 100, 100);
    await r.engine.advance(DT);
    expect(r.engine.isAlive(a)).toBe(false);
    expect(r.read(p, r.c.Score).value).toBe(10);
    expect(r.count(r.c.BulletTag)).toBe(1);
  });

  it("takes a life from a player hit by an asteroid and none from an invincible one", async () => {
    const r = await boot(["Collision"]);
    const hit = player(r, 100, 550);
    const shielded = player(r, 600, 550, { invincible: 1 });
    const a = asteroid(r, 100, 550);
    const b = asteroid(r, 600, 550);
    await r.engine.advance(DT);
    expect([r.engine.isAlive(a), r.engine.isAlive(b)]).toEqual([false, true]);
    expect(r.read(hit, r.c.Score)).toMatchObject({ lives: 2, invincible: 2.5 });
    expect(r.read(shielded, r.c.Score)).toMatchObject({ lives: 3, invincible: 1 });
  });
});

// ─── Input ────────────────────────────────────────────────────────────────────

describe("generated InputSystem", () => {
  it("fires one bullet per cooldown", async () => {
    const r = await boot(["Input"]);
    const p = player(r, 400, 500);
    press("Space");
    await r.engine.advance(DT);
    await r.engine.advance(DT);
    expect(r.count(r.c.BulletTag)).toBe(1);
    expect(r.read(p, r.c.Shooter).timer).toBeCloseTo(0.25 - DT, 5);
  });

  it("starts the fired bullet at the ship nose with the prefab defaults", async () => {
    const r = await boot(["Input"]);
    player(r, 400, 500);
    press("Space");
    await r.engine.advance(DT);
    const ids: EntityId[] = [];
    for (const e of r.engine.createQuery([r.c.BulletTag]).each()) ids.push(e.id);
    expect(ids).toHaveLength(1);
    const [id] = ids;
    if (id === undefined) throw new Error("no bullet was fired");
    expect(r.read(id, r.c.Position)).toEqual({ x: 400, y: 480 });
    expect(r.read(id, r.c.Velocity)).toEqual({ vx: 0, vy: -500 });
    expect(r.read(id, r.c.BulletTag)).toEqual({ lifetime: 2.5 });
    expect(r.read(id, r.c.Size)).toEqual({ w: 4, h: 14 });
  });

  it("fires only from a ship whose weapon timer is spent", async () => {
    const r = await boot(["Input"]);
    const busy = player(r, 200, 500, { timer: 1 });
    player(r, 600, 500);
    press("Space");
    await r.engine.advance(DT);
    expect(r.count(r.c.BulletTag)).toBe(1);
    expect(r.read(busy, r.c.Shooter).timer).toBeCloseTo(1 - DT, 5);
  });

  it("moves the ship with the arrow keys", async () => {
    const r = await boot(["Input"]);
    const p = player(r, 400, 500);
    press("ArrowLeft");
    await r.engine.advance(DT);
    expect(r.read(p, r.c.Position).x).toBeCloseTo(400 - 280 * DT, 3);
  });
});

// ─── Spawn and Render ─────────────────────────────────────────────────────────

describe("generated SpawnSystem and RenderSystem", () => {
  it("spawns one asteroid per interval", async () => {
    const r = await boot(["Spawn"], { maxDeltaSeconds: 1 });
    player(r, 400, 500);
    player(r, 300, 500);
    for (let frame = 0; frame < 5; frame += 1) await r.engine.advance(0.5);
    expect(r.count(r.c.AsteroidTag)).toBe(1);
  });

  it("draws one element per bullet, asteroid and ship, and the score", async () => {
    const r = await boot(["Render"]);
    const p = player(r, 400, 500);
    r.engine.addComponent(p, r.c.Score, { value: 40, lives: 3, invincible: 0 });
    bullet(r, 100, 300, 0);
    bullet(r, 200, 300, 0);
    asteroid(r, 300, 100);
    asteroid(r, 400, 100);
    await r.engine.advance(DT);
    const root = document.getElementById("gwen-game-root");
    expect(root?.children.length).toBe(2 + 2 + 1 + 1);
    expect(root?.textContent).toContain("SCORE  40");
  });
});

// ─── Whole game ───────────────────────────────────────────────────────────────

function populate(r: Rig): void {
  player(r, 400, 500);
  bullet(r, 100, 300, -500);
  bullet(r, 300, 200, -500);
  asteroid(r, 100, 100, { vy: 60 });
  asteroid(r, 300, 200, { vy: 60 });
}

it("the five generated systems run 3 frames with no error event and no CORE:QUERY_PER_ENTITY_PATH", async () => {
  const r = await boot(FIVE);
  populate(r);
  for (let frame = 0; frame < 3; frame += 1) await r.engine.advance(1 / 60);
  const seen = r.events.filter(
    (e) => e.level === "error" || e.level === "fatal" || e.code === "CORE:QUERY_PER_ENTITY_PATH",
  );
  expect(seen).toEqual([]);
});

it.each(FIVE)("%s runs 3 frames on an empty world with no error event", async (name) => {
  const r = await boot([name]);
  for (let frame = 0; frame < 3; frame += 1) await r.engine.advance(1 / 60);
  expect(r.events.filter((e) => e.level === "error" || e.level === "fatal")).toEqual([]);
});

it("the four systems without the input module run 3 frames with no error event", async () => {
  const r = await boot(FIVE, { input: false });
  populate(r);
  for (let frame = 0; frame < 3; frame += 1) await r.engine.advance(1 / 60);
  expect(r.events.filter((e) => e.level === "error" || e.level === "fatal")).toEqual([]);
});

it("two engines move their own bullets", async () => {
  const a = await boot(["Movement"]);
  const b = await boot(["Movement"]);
  const inA = bullet(a, 100, 300, -64);
  const inB = bullet(b, 100, 300, -128);
  await a.engine.advance(DT);
  await b.engine.advance(DT);
  expect([a.read(inA, a.c.Position).y, b.read(inB, b.c.Position).y]).toEqual([299, 298]);
});
