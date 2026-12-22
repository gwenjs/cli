/**
 * A project made by `gwen init` types the whole P3 surface: `definePrefab(list, { init })`,
 * `set(C, patch)`, `set.row`, `set.at`, `set.at3d`, and `spawn(props, place)` on an actor, a prefab
 * and a pool. Once with explicit imports, once with none after `gwen prepare` (auto-import globals).
 *
 * The game is scaffolded by the real `initCommand`; `src/p3-surface.ts` is checked by the real
 * TypeScript compiler. The misuse lines are held by `// @ts-expect-error` in that file only.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepare } from "../../src/index.js";
import { diagnose, generateGame, type GeneratedGame } from "../generated-game.js";

const FILE = "src/p3-surface.ts";
const PROPS = "{ x: 1, y: 2, hp: 3 }";

interface Misuse {
  /** The wrong call, on one line. */
  bad: string;
  /** A correct call to put in its place. */
  good: string;
  /** The TypeScript error the wrong call raises. */
  code: number;
}

const MISUSES: Misuse[] = [
  { bad: "set(Size, { w: 1 });", good: "set(Position, { x: 1 });", code: 2345 },
  {
    bad: "usePrefab(Shot).spawn({ x: 1, y: 2 });",
    good: `usePrefab(Shot).spawn(${PROPS});`,
    code: 2345,
  },
  {
    bad: `usePrefab(Shot).spawn(${PROPS}, { at: [1] });`,
    good: `usePrefab(Shot).spawn(${PROPS}, { at: [1, 2] });`,
    code: 2322,
  },
  {
    bad: 'usePrefab(Shot).spawn({ x: 1, y: 2, hp: "x" });',
    good: `usePrefab(Shot).spawn(${PROPS});`,
    code: 2322,
  },
];

/** How the misuse lines are written: held by a directive, bare, or one of them made correct. */
type Held = "all" | "none" | number;

/** The text of `src/p3-surface.ts`. The factory of `Shot` has no annotation but its props. */
function surface(auto: boolean, held: Held = "all"): string {
  const line = (index: number): string => {
    const misuse = MISUSES[index];
    if (misuse === undefined) throw new Error(`no misuse ${index}`);
    const directive = `// @ts-expect-error misuse ${index}`;
    if (held === "none") return misuse.bad;
    return `${directive}\n${held === index ? misuse.good : misuse.bad}`;
  };
  return [
    ...(auto
      ? []
      : [
          'import { defineActor, defineActorPool, definePrefab, placePrefab, useActor, useActorPool, usePrefab } from "@gwenjs/core/actor";',
        ]),
    'import type { PrefabInit, PrefabSetter, SpawnPlace } from "@gwenjs/core/actor";',
    'import { Position, Size, Velocity } from "./components/Game";',
    "",
    "const Shot = definePrefab([Position, { def: Velocity, defaults: { vx: 0, vy: -300 } }], {",
    "  init: (p: { x: number; y: number; hp: number }, set) => {",
    "    set(Position, { x: p.x });",
    "    const row = set.row(Velocity);",
    "    row.vy = -p.hp;",
    "    set.at(p.x, p.y);",
    "    set.at3d(p.x, p.y, 0);",
    line(0),
    "  },",
    "});",
    "",
    "export const nudge: PrefabInit<{ x: number }, typeof Position> = (p, set) =>",
    "  set(Position, { x: p.x });",
    "export function writeX(set: PrefabSetter<typeof Position>, x: number): void {",
    "  set(Position, { x });",
    "}",
    "",
    "const ShotActor = defineActor(Shot, (props: { x: number; y: number; hp: number }) => ({ props }));",
    "const ShotPool = defineActorPool(ShotActor, { size: 4 });",
    "",
    "export function fire(): void {",
    "  const place: SpawnPlace = { at: [1, 2], rotation: 0.5, scale: [1, 2] };",
    `  useActor(ShotActor).spawn(${PROPS}, place);`,
    `  usePrefab(Shot).spawn(${PROPS}, { at: [1, 2, 3] });`,
    `  useActorPool(ShotPool).acquire(${PROPS}, { rotation: 1 });`,
    `  placePrefab(Shot, { at: [0, 0], props: ${PROPS} });`,
    line(1),
    line(2),
    line(3),
    "}",
    "",
  ].join("\n");
}

/** The 1-based line of `text` that holds `needle`. */
function lineOf(text: string, needle: string): number {
  const index = text.split("\n").findIndex((l) => l.includes(needle));
  if (index < 0) throw new Error(`no line holds ${needle}`);
  return index + 1;
}

const games: GeneratedGame[] = [];

afterEach(async () => {
  while (games.length > 0) await games.pop()?.dispose();
});

async function write(game: GeneratedGame, text: string): Promise<string[]> {
  await fs.writeFile(path.join(game.dir, FILE), text, "utf-8");
  return diagnose(game.dir);
}

async function prepared(): Promise<GeneratedGame> {
  const game = await generateGame({ input: true });
  games.push(game);
  const result = await prepare({ projectDir: game.dir });
  expect({ success: result.success, errors: result.errors }).toEqual({ success: true, errors: [] });
  return game;
}

describe("the P3 surface in a generated project", () => {
  it.each([true, false])(
    "P3 surface typechecks with imports (input: %s)",
    { timeout: 120_000 },
    async (input) => {
      const game = await generateGame({ input });
      games.push(game);
      expect(await write(game, surface(false))).toEqual([]);
    },
  );

  it("P3 surface typechecks with auto-imports after prepare", { timeout: 120_000 }, async () => {
    const game = await prepared();
    expect(await write(game, surface(true))).toEqual([]);
    // A second prepare leaves the project tsconfig as it was.
    const first = await fs.readFile(path.join(game.dir, "tsconfig.json"), "utf-8");
    const again = await prepare({ projectDir: game.dir });
    expect(again.success).toBe(true);
    expect(await fs.readFile(path.join(game.dir, "tsconfig.json"), "utf-8")).toBe(first);
    expect(diagnose(game.dir)).toEqual([]);
  });

  it("a project with no include inherits the .gwen types", { timeout: 120_000 }, async () => {
    const game = await prepared();
    const file = path.join(game.dir, "tsconfig.json");
    const tsconfig: Record<string, unknown> = JSON.parse(await fs.readFile(file, "utf-8"));
    delete tsconfig["include"];
    await fs.writeFile(file, JSON.stringify(tsconfig), "utf-8");
    expect(await write(game, surface(true))).toEqual([]);
  });

  it("auto-import globals are missing before prepare", { timeout: 120_000 }, async () => {
    const game = await generateGame({ input: true });
    games.push(game);
    const found = await write(game, surface(true));
    expect(found).toContain(`TS2304 ${FILE}:${lineOf(surface(true), "definePrefab(")}`);
  });

  it.each([false, true])(
    "each misuse is a type error: bare, it raises its own code (auto: %s)",
    { timeout: 120_000 },
    async (auto) => {
      const game = auto ? await prepared() : await generateGame({ input: true });
      if (!auto) games.push(game);
      const text = surface(auto, "none");
      const expected = MISUSES.map((m) => `TS${m.code} ${FILE}:${lineOf(text, m.bad)}`);
      expect(await write(game, text)).toEqual(expected);
    },
  );

  it.each([false, true])(
    "each directive holds a real error: a correct call makes it TS2578 (auto: %s)",
    { timeout: 120_000 },
    async (auto) => {
      const game = auto ? await prepared() : await generateGame({ input: true });
      if (!auto) games.push(game);
      for (const [index, misuse] of MISUSES.entries()) {
        const text = surface(auto, index);
        const directive = `// @ts-expect-error misuse ${index}`;
        expect({ index, found: await write(game, text) }).toEqual({
          index,
          found: [`TS2578 ${FILE}:${lineOf(text, directive)}`],
        });
        expect(text).toContain(misuse.good);
      }
    },
  );
});
