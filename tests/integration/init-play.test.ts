/**
 * The game written by `gwen init` is PLAYED: scaffolded by the real command, built by the real
 * `build()`, loaded in Chromium, and driven frame by frame by hand (no wall clock, no retry).
 *
 * `Math.random` is seeded in the page, so the asteroids that spawn are the same on every run.
 * The tests read what the game DRAWS, never its inner state.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { build } from "../../src/index.js";
import { generateGame, type GeneratedGame } from "../generated-game.js";
import { serveFolder, type StaticServer } from "../static-server.js";

const FRAME_MS = 1000 / 60;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

// The hand-driven clock the page gets from `play`.
declare global {
  interface Window {
    __pending: () => number;
    __frame: (ms: number) => Promise<void>;
    __wait: (ms: number) => void;
  }
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
interface Drawn {
  ship: Box | undefined;
  asteroids: Box[];
  bullets: Box[];
  score: number;
  lives: number;
}

interface Served {
  game: GeneratedGame;
  server: StaticServer;
}

const served: Served[] = [];
let browser: Browser;
const pages: Page[] = [];

/** Scaffolds, builds and serves a game. The project reads the cli `node_modules`, like an installed one. */
async function serve(input: boolean): Promise<Served> {
  const game = await generateGame({ input });
  await fs.symlink(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../node_modules"),
    path.join(game.dir, "node_modules"),
    "dir",
  );
  const result = await build({ projectDir: game.dir });
  if (!result.success) throw new Error(`build failed: ${result.errors.join("\n")}`);
  const server = await serveFolder(path.join(game.dir, "dist"));
  const entry = { game, server };
  served.push(entry);
  return entry;
}

beforeAll(async () => {
  browser = await chromium.launch();
});

afterEach(async () => {
  while (pages.length > 0) await pages.pop()?.close();
});

afterAll(async () => {
  await browser?.close();
  for (const s of served) {
    await s.server.close();
    await s.game.dispose();
  }
});

/**
 * Opens the game with a hand-driven clock and a seeded `Math.random`, then presses START.
 * One `frame(n)` moves the game by n frames of 1/60 s. `coreDelay` holds the WASM core back, in ms.
 */
async function play(entry: Served, seed = 12345, coreDelay = 0) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  pages.push(page);
  const errors: string[] = [];
  const seen: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => seen.push(`${m.type()}: ${m.text()}`));
  page.on("requestfailed", (r) => seen.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => r.status() >= 400 && seen.push(`${r.status()}: ${r.url()}`));
  await page.addInitScript((start: number) => {
    let seed = start;
    Math.random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    let now = 1000;
    let id = 0;
    const callbacks = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = (cb) => {
      id += 1;
      callbacks.set(id, cb);
      return id;
    };
    window.cancelAnimationFrame = (i) => void callbacks.delete(i);
    performance.now = () => now;
    const settle = () =>
      new Promise<void>((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => resolve();
        channel.port2.postMessage(0);
      });
    window.__pending = () => callbacks.size;
    // Time that passes with no picture: a key can land anywhere between two pictures.
    window.__wait = (ms) => {
      now += ms;
    };
    window.__frame = async (ms: number) => {
      now += ms;
      const all = [...callbacks.values()];
      callbacks.clear();
      for (const cb of all) cb(now);
      await settle();
      await settle();
    };
  }, seed);
  // The pictures the game had asked for, each time a core that was held back is let go.
  const askedBeforeCore: number[] = [];
  if (coreDelay > 0) {
    await page.route("**/*.wasm", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, coreDelay));
      askedBeforeCore.push(await page.evaluate(() => window.__pending()));
      await route.continue();
    });
  }
  await page.goto(entry.server.url);
  // By default Playwright waits on `requestAnimationFrame`, that nothing drives before `frames`.
  await page
    .waitForFunction(() => window.__pending() > 0, undefined, { polling: 50 })
    .catch((cause: unknown) => {
      throw new Error(`the game asked for no picture: ${[...errors, ...seen].join("\n")}`, {
        cause,
      });
    });
  const frames = (n: number) =>
    page.evaluate(
      async ([count, ms]) => {
        for (let i = 0; i < count; i += 1) await window.__frame(ms);
      },
      [n, FRAME_MS],
    );
  await frames(2);
  await page.click("#gwen-start");
  await frames(3);
  return { page, frames, errors, askedBeforeCore };
}

/** Reads the boxes the game drew (their style, so a rotation does not widen them) and its HUD. */
const read = (page: Page): Promise<Drawn> =>
  page.evaluate(() => {
    const box = (el: HTMLElement): Box => ({
      left: parseFloat(el.style.left),
      top: parseFloat(el.style.top),
      width: parseFloat(el.style.width),
      height: parseFloat(el.style.height),
    });
    const root = document.getElementById("gwen-game-root");
    const all = root
      ? [...root.children].filter((c): c is HTMLElement => c instanceof HTMLElement)
      : [];
    const by = (color: string) => all.filter((el) => el.style.background === color).map(box);
    const hud = root?.textContent ?? "";
    return {
      ship: by("rgb(79, 255, 176)")[0],
      asteroids: by("rgb(136, 136, 170)"),
      bullets: by("rgb(255, 230, 0)"),
      score: Number(/SCORE\s+(\d+)/.exec(hud)?.[1] ?? Number.NaN),
      lives: (hud.match(/♥/g) ?? []).length,
    };
  });

const centreX = (b: Box) => b.left + b.width / 2;
describe.each([true, false])("the played starter (input module: %s)", (input) => {
  let entry: Served;
  beforeAll(async () => {
    entry = await serve(input);
  }, 240_000);

  it("puts the ship at the bottom centre after START", { timeout: 60_000 }, async () => {
    const { page, errors } = await play(entry);
    const { ship } = await read(page);
    expect(ship).toBeDefined();
    if (!ship) return;
    expect(centreX(ship)).toBeCloseTo(400, 0);
    expect(ship.top + ship.height).toBeGreaterThan(450);
    expect(ship.top + ship.height).toBeLessThanOrEqual(600);
    expect(errors).toEqual([]);
  });

  it("starts when its core comes long after the page", { timeout: 60_000 }, async () => {
    const { page, errors, askedBeforeCore } = await play(entry, 12345, 1000);
    expect(askedBeforeCore).toEqual([0]);
    expect((await read(page)).ship).toBeDefined();
    expect(errors).toEqual([]);
  });

  it("brings the asteroids at different places", { timeout: 60_000 }, async () => {
    const { page } = await play(entry);
    // A new asteroid is the one drawn higher than every asteroid of the frame before.
    const places = await page.evaluate(async (ms) => {
      const frame: (ms: number) => Promise<void> = Reflect.get(window, "__frame");
      const rocks = () =>
        [...(document.getElementById("gwen-game-root")?.children ?? [])]
          .filter((c): c is HTMLElement => c instanceof HTMLElement)
          .filter((el) => el.style.background === "rgb(136, 136, 170)")
          .map((el) => ({
            top: parseFloat(el.style.top),
            x: parseFloat(el.style.left) + parseFloat(el.style.width) / 2,
          }));
      const xs: number[] = [];
      let highest = Infinity;
      for (let i = 0; i < 720; i += 1) {
        await frame(ms);
        const now = rocks().sort((a, b) => a.top - b.top);
        if (now.length > 0 && now[0].top < highest) xs.push(Math.round(now[0].x));
        highest = now.length > 0 ? now[0].top : Infinity;
      }
      return xs;
    }, FRAME_MS);
    expect(places.length).toBeGreaterThanOrEqual(6);
    expect(new Set(places).size).toBeGreaterThanOrEqual(5);
    expect(Math.max(...places) - Math.min(...places)).toBeGreaterThan(300);
  });

  it("lets each asteroid fall at its own speed", { timeout: 60_000 }, async () => {
    const { page, frames } = await play(entry);
    await frames(200);
    const before = (await read(page)).asteroids;
    await frames(10);
    const after = (await read(page)).asteroids;
    // Nothing left the screen in ten frames: the asteroids keep their order.
    expect(after.length).toBeGreaterThanOrEqual(before.length);
    const falls = before.map((b, i) => (after[i]?.top ?? 0) - b.top);
    expect(falls.length).toBeGreaterThanOrEqual(2);
    expect(new Set(falls.map((d) => d.toFixed(1))).size).toBeGreaterThan(1);
  });
});

describe("the played starter with its input module", () => {
  let entry: Served;
  beforeAll(async () => {
    entry = await serve(true);
  }, 240_000);

  const key = (page: Page, type: "keydown" | "keyup", code: string) =>
    page.evaluate(
      ([t, c]) => void window.dispatchEvent(new KeyboardEvent(t, { code: c })),
      [type, code],
    );

  it(
    "does not hit a player who stands still by all the asteroids at once",
    { timeout: 60_000 },
    async () => {
      const { page } = await play(entry);
      // Asteroids that pass the height of the ship beside it, without crossing its x range.
      const outcome = await page.evaluate(async (ms) => {
        const drawn = (color: string) =>
          [...(document.getElementById("gwen-game-root")?.children ?? [])]
            .filter(
              (c): c is HTMLElement => c instanceof HTMLElement && c.style.background === color,
            )
            .map((el) => ({
              left: parseFloat(el.style.left),
              top: parseFloat(el.style.top),
              width: parseFloat(el.style.width),
              height: parseFloat(el.style.height),
            }));
        let beside = 0;
        for (let i = 0; i < 900; i += 1) {
          await window.__frame(ms);
          const ship = drawn("rgb(79, 255, 176)")[0];
          if (!ship) continue;
          for (const rock of drawn("rgb(136, 136, 170)")) {
            const sameHeight =
              rock.top < ship.top + ship.height && ship.top < rock.top + rock.height;
            const sameX = rock.left < ship.left + ship.width && ship.left < rock.left + rock.width;
            if (sameHeight && !sameX) beside += 1;
          }
        }
        return beside;
      }, FRAME_MS);
      expect(outcome).toBeGreaterThan(0);
      expect((await read(page)).lives).toBeGreaterThanOrEqual(2);
    },
  );

  it("moves the ship with the keys", { timeout: 60_000 }, async () => {
    const { page, frames } = await play(entry);
    const start = (await read(page)).ship;
    await key(page, "keydown", "ArrowRight");
    await frames(20);
    await key(page, "keyup", "ArrowRight");
    const right = (await read(page)).ship;
    await key(page, "keydown", "ArrowLeft");
    await frames(20);
    await key(page, "keyup", "ArrowLeft");
    const back = (await read(page)).ship;
    if (!start || !right || !back) throw new Error("no ship drawn");
    expect(centreX(right)).toBeGreaterThan(centreX(start) + 50);
    expect(centreX(back)).toBeCloseTo(centreX(start), 0);
  });

  it.each(SEEDS)(
    "removes the asteroid a bullet is seen to touch and raises the score (seed %i)",
    { timeout: 120_000 },
    async (seed) => {
      const { page } = await play(entry, seed);
      const outcome = await page.evaluate(async (ms) => {
        const key = (type: string, code: string) =>
          window.dispatchEvent(new KeyboardEvent(type, { code }));
        const drawn = (color: string) =>
          [...(document.getElementById("gwen-game-root")?.children ?? [])]
            .filter(
              (c): c is HTMLElement => c instanceof HTMLElement && c.style.background === color,
            )
            .map((el) => ({
              left: parseFloat(el.style.left),
              top: parseFloat(el.style.top),
              width: parseFloat(el.style.width),
              height: parseFloat(el.style.height),
            }));
        // The part of two boxes that is drawn together, and on the screen (y >= 0).
        const seenTogether = (a: Box, b: Box) =>
          a.left < b.left + b.width &&
          b.left < a.left + a.width &&
          Math.max(a.top, b.top) < Math.min(a.top + a.height, b.top + b.height) &&
          Math.min(a.top + a.height, b.top + b.height) > 0;
        // A key event only when the wanted direction changes.
        let held = 0;
        const steer = (want: number) => {
          if (want === held) return;
          if (held < 0) key("keyup", "ArrowLeft");
          if (held > 0) key("keyup", "ArrowRight");
          if (want < 0) key("keydown", "ArrowLeft");
          if (want > 0) key("keydown", "ArrowRight");
          held = want;
        };
        let score = 0;
        let seenTouching = 0;
        key("keydown", "Space");
        for (let i = 0; i < 6000 && score < 100; i += 1) {
          const ship = drawn("rgb(79, 255, 176)")[0];
          // The lowest asteroid that is still above the ship.
          const target = drawn("rgb(136, 136, 170)")
            .filter((r) => !ship || r.top + r.height <= ship.top)
            .sort((a, b) => b.top - a.top)[0];
          if (ship && target) {
            const dx = target.left + target.width / 2 - (ship.left + ship.width / 2);
            steer(dx < -8 ? -1 : dx > 8 ? 1 : 0);
          } else steer(0);
          await window.__frame(ms);
          const rocks = drawn("rgb(136, 136, 170)");
          for (const bullet of drawn("rgb(255, 230, 0)")) {
            if (rocks.some((rock) => seenTogether(bullet, rock))) seenTouching += 1;
          }
          const hud = document.getElementById("gwen-game-root")?.textContent ?? "";
          score = Number(/SCORE\s+(\d+)/.exec(hud)?.[1] ?? 0);
        }
        return { score, seenTouching };
      }, FRAME_MS);
      expect(outcome.seenTouching).toBe(0);
      expect(outcome.score).toBeGreaterThanOrEqual(100);
    },
  );
});

describe("the played starter at the rate of the screen", () => {
  let entry: Served;
  beforeAll(async () => {
    entry = await serve(true);
  }, 240_000);

  it.each([60, 75, 144, 240])(
    "draws one picture per picture of a %i Hz screen and runs 60 steps in one second, nothing set",
    { timeout: 60_000 },
    async (screen) => {
      const { page } = await play(entry);
      const outcome = await page.evaluate(async (hz) => {
        // The render system makes a new ship element at each picture it draws. With the right key
        // held, the ship moves by 280 / 60 px at each step.
        const ship = () =>
          [...(document.getElementById("gwen-game-root")?.children ?? [])].find(
            (c): c is HTMLElement =>
              c instanceof HTMLElement && c.style.background === "rgb(79, 255, 176)",
          );
        const left = (el: HTMLElement | undefined) => parseFloat(el?.style.left ?? "");
        // Start half a step after a step: the second then holds 60 whole steps, and a rounding of the
        // clock cannot move one across its ends.
        await window.__frame(1000 / 120);
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight" }));
        let pictures = 0;
        let steps = 0;
        const moves = new Set<string>();
        let last = ship();
        for (let i = 0; i < hz; i += 1) {
          await window.__frame(1000 / hz);
          const next = ship();
          if (next !== last) pictures += 1;
          const move = left(next) - left(last);
          if (move !== 0) {
            steps += 1;
            moves.add(move.toFixed(1));
          }
          last = next;
        }
        return { pictures, steps, moves: [...moves] };
      }, screen);
      expect(outcome).toEqual({ pictures: screen, steps: 60, moves: ["4.7"] });
    },
  );

  it.each([60, 144])(
    "fires exactly one bullet for a Space shorter than a step, wherever it lands (%i Hz)",
    { timeout: 120_000 },
    async (screen) => {
      const { page } = await play(entry);
      const outcome = await page.evaluate(async (hz) => {
        const period = 1000 / hz;
        const key = (type: string) =>
          window.dispatchEvent(new KeyboardEvent(type, { code: "Space" }));
        const bullets = () =>
          [...(document.getElementById("gwen-game-root")?.children ?? [])].filter(
            (c) => c instanceof HTMLElement && c.style.background === "rgb(255, 230, 0)",
          ).length;
        // The asteroids fall on the sides, away from the ship: none can take a bullet at the muzzle.
        Math.random = () => 0;
        const fired: number[] = [];
        const delays: number[] = [];
        // At 144 Hz twelve pictures hold five steps, then the pattern starts again.
        for (const at of [0.1, 0.5, 0.9]) {
          for (let phase = 0; phase < 12; phase += 1) {
            window.__wait(period * at);
            key("keydown");
            window.__wait(period * 0.05);
            key("keyup");
            await window.__frame(period * (0.95 - at));
            // Half a second: a second shot (cooldown 0.22 s) would be drawn with the first one.
            let most = bullets();
            let delay = most > 0 ? 0 : -1;
            for (let i = 1; i < hz / 2; i += 1) {
              await window.__frame(period);
              most = Math.max(most, bullets());
              if (delay < 0 && most > 0) delay = i;
            }
            fired.push(most);
            delays.push(delay);
            // The bullet leaves the screen. 12 n + 1 pictures a round: the next one is a phase later.
            for (let i = hz / 2; i < hz * 2 + 1; i += 1) await window.__frame(period);
          }
        }
        return { fired, delays: [...new Set(delays)].sort() };
      }, screen);
      expect(outcome.fired).toEqual(Array.from({ length: 36 }, () => 1));
      // At 144 Hz a step comes every 2 or 3 pictures: a press waits for 0, 1 or 2 pictures with no step.
      expect(outcome.delays).toEqual(screen === 60 ? [0] : [0, 1, 2]);
    },
  );
});

describe("the played starter without an input module", () => {
  let entry: Served;
  beforeAll(async () => {
    entry = await serve(false);
  }, 240_000);

  it(
    "ends the invincibility after a hit, so the ship can be hit again",
    { timeout: 120_000 },
    async () => {
      const { page, frames } = await play(entry);
      // A ship that stands still is hit by the asteroids that fall on it. One hit grants 2.5 s of
      // invincibility: after 120 s, more than one hit must have landed.
      await frames(7200);
      expect((await read(page)).lives).toBeLessThanOrEqual(1);
    },
  );
});
