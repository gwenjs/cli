// @vitest-environment happy-dom
/**
 * The scenes written by `gwen init` navigate with `useScenes()` on a real engine.
 *
 * The project is scaffolded by the real command (`tests/generated-game.ts`). Its scenes are found by
 * the gwen scanner, the main scene comes from the generated config through `resolveMainScene`, and
 * `startScenes` enters it: the start path of the generated entry. Nothing from `@gwenjs/*` is mocked.
 */

import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { startScenes } from "@gwenjs/core/bootstrap";
import type { SceneFactory } from "@gwenjs/core/scene";
import type { GwenEngine } from "@gwenjs/core";
import type { GwenSceneNavigator } from "@gwenjs/schema";
import { InputPlugin } from "@gwenjs/input";
import type {} from "@gwenjs/input/augment";
import { resolveMainScene, scanScenes } from "@gwenjs/vite/scanners";
import { generateGame, type GeneratedGame } from "../generated-game.js";

const games: GeneratedGame[] = [];
const engines: GwenEngine[] = [];

afterEach(async () => {
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Escape" }));
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  while (engines.length > 0) await engines.pop()?.stop();
  while (games.length > 0) await games.pop()?.dispose();
});

interface Prepared {
  /** Scene names in discovery order. */
  discovered: string[];
  /** The scene the generated entry enters first. */
  main: string | undefined;
  scenes: SceneFactory[];
  input: boolean;
}

/** Scaffolds a game, finds its scenes and resolves the main scene of its config. */
async function prepare(input: boolean): Promise<Prepared> {
  const game = await generateGame({ input });
  games.push(game);
  const scanned = scanScenes(game.dir);
  const scenes: SceneFactory[] = [];
  for (const info of scanned) {
    const mod = await game.load<Record<string, SceneFactory>>(path.join("scenes", info.file));
    const scene = mod[info.className];
    if (scene === undefined) throw new Error(`no export ${info.className} in ${info.file}`);
    scenes.push(scene);
  }
  const config: { default?: { mainScene?: unknown } } = await import(
    /* @vite-ignore */ path.join(game.dir, "gwen.config.ts")
  );
  const fromConfig = config.default?.mainScene;
  const main = resolveMainScene(scanned, typeof fromConfig === "string" ? fromConfig : undefined);
  return { discovered: scanned.map((info) => info.sceneName), main, scenes, input };
}

/** Starts the prepared scenes on a real engine, on the main scene. */
async function start(
  prepared: Prepared,
): Promise<{ engine: GwenEngine; navigator: GwenSceneNavigator }> {
  const engine = await createEngine({ maxEntities: 200 });
  engines.push(engine);
  await engine.startExternal();
  if (prepared.input) await engine.use(InputPlugin());
  await startScenes(
    engine,
    (registry) => prepared.scenes.forEach((scene) => registry.register(scene)),
    prepared.main,
  );
  const navigator = engine.tryInject("scenes");
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return { engine, navigator };
}

/** Prepares the game with input, checks its three scenes and main scene, then starts it. */
async function startFull(): Promise<{ engine: GwenEngine; navigator: GwenSceneNavigator }> {
  const prepared = await prepare(true);
  expect({ discovered: prepared.discovered, main: prepared.main }).toEqual({
    discovered: ["Game", "Menu", "Pause"],
    main: "Menu",
  });
  return start(prepared);
}

/** Advances a few frames, with a macrotask between two, so a started move ends. */
async function frames(engine: GwenEngine, count = 4): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    await engine.advance(1 / 60);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/** Presses and releases Escape, one frame each. */
async function escape(engine: GwenEngine): Promise<void> {
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape" }));
  await frames(engine);
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Escape" }));
  await frames(engine);
}

async function clickStart(engine: GwenEngine): Promise<void> {
  const button = document.getElementById("gwen-start");
  if (!(button instanceof HTMLElement)) throw new Error("the menu shows no start button");
  button.click();
  await frames(engine);
}

describe("generated scenes", () => {
  it("start in the menu although the scanner finds another scene first", async () => {
    const { navigator } = await startFull();
    expect(navigator.current).toBe("Menu");
  });

  it("menu push(Game), Escape push(Pause), Escape back(), each ok", async () => {
    const { engine, navigator } = await startFull();
    const push = vi.spyOn(navigator, "push");
    const back = vi.spyOn(navigator, "back");

    await clickStart(engine);
    expect(push).toHaveNthResolvedWith(1, { ok: true, scene: "Game", from: "Menu" });
    expect(navigator.stack).toEqual(["Game"]);

    await escape(engine);
    expect(push).toHaveNthResolvedWith(2, { ok: true, scene: "Pause", from: "Game" });
    expect(navigator.stack).toEqual(["Game", "Pause"]);

    await escape(engine);
    expect(back).toHaveNthResolvedWith(1, { ok: true, scene: "Game", from: "Pause" });
    expect(navigator.stack).toEqual(["Game"]);
  });

  it("opens the pause a second time, and back() from the game returns to the menu", async () => {
    const { engine, navigator } = await startFull();
    const push = vi.spyOn(navigator, "push");
    await clickStart(engine);
    await escape(engine);
    await escape(engine);
    await escape(engine);
    expect(push).toHaveNthResolvedWith(3, { ok: true, scene: "Pause", from: "Game" });
    expect(navigator.stack).toEqual(["Game", "Pause"]);
    await escape(engine);

    expect(await navigator.back()).toEqual({ ok: true, scene: "Menu", from: "Game" });
    expect(document.getElementById("gwen-start")).not.toBeNull();
  });

  it("runs the game systems once the game is entered", async () => {
    const { engine } = await startFull();
    await clickStart(engine);
    expect(document.getElementById("gwen-game-root")?.textContent ?? "").toContain("SCORE  0");
  });

  it("without the input module: menu push(Game) ok, no pause scene", async () => {
    const prepared = await prepare(false);
    expect({ discovered: prepared.discovered, main: prepared.main }).toEqual({
      discovered: ["Game", "Menu"],
      main: "Menu",
    });
    const { engine, navigator } = await start(prepared);
    const push = vi.spyOn(navigator, "push");
    await clickStart(engine);
    expect(push).toHaveNthResolvedWith(1, { ok: true, scene: "Game", from: "Menu" });
    expect(navigator.stack).toEqual(["Game"]);
  });
});
