/**
 * The game written by `gwen init` is PLAYED: scaffolded by the real command, built by the real
 * `build()`, loaded in Chromium, and driven frame by frame by hand (no wall clock, no retry).
 *
 * `Math.random` is seeded in the page, so the asteroids that spawn are the same on every run.
 * The tests read what the game DRAWS, never its inner state.
 */

import { createServer, type Server } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { build } from "../../src/index.js";
import { generateGame, type GeneratedGame } from "../generated-game.js";

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
  ".json": "application/json",
};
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
  server: Server;
  url: string;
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
  const root = path.join(game.dir, "dist");
  const server = createServer((req, res) => {
    const file = path.join(root, new URL(req.url ?? "/", "http://x").pathname);
    const target = file.endsWith("/") ? path.join(file, "index.html") : file;
    fs.readFile(target).then(
      (body) => {
        res.writeHead(200, {
          "content-type": MIME[path.extname(target)] ?? "application/octet-stream",
        });
        res.end(body);
      },
      () => {
        res.writeHead(404);
        res.end();
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  const entry = { game, server, url: `http://localhost:${address.port}/` };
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
    await new Promise((resolve) => s.server.close(resolve));
    await s.game.dispose();
  }
});

/**
 * Opens the game with a hand-driven clock and a seeded `Math.random`, then presses START.
 * One `frame(n)` moves the game by n frames of 1/60 s.
 */
async function play(entry: Served, late: number, seed = 12345) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  pages.push(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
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
  const loads: string[] = [];
  page.on("console", (m) => loads.push("console " + m.type() + " " + m.text()));
  page.on("requestfailed", (r) => loads.push("requestfailed " + r.url() + " " + r.failure()?.errorText));
  page.on("response", (r) => { if (r.status() >= 400) loads.push("status " + r.status() + " " + r.url()); });
  page.on("framenavigated", (f) => loads.push("navigated " + f.url()));
  if (late > 0) await page.route("**/*.wasm", async (route) => { await new Promise((r) => setTimeout(r, late)); await route.continue(); });
  await page.goto(entry.url);
  const atLoad = await page.evaluate(() => window.__pending());
  const wait = await page.waitForFunction(() => window.__pending() > 0, undefined, { timeout: 3000 }).then(() => "ok", (e: Error) => e.message.split("\n")[0]);
  // The wait of Playwright can be one of the pending callbacks: the START button is the game.
  const button = await page.waitForSelector("#gwen-start", { state: "attached", timeout: 3000 }).then(() => true, () => false);
  const pending = await page.evaluate(() => window.__pending());
  await page.close();
  return { atLoad, wait, button, pending, errors, loads };
}

describe("probe", () => {
  it.each([{ late: 0, loads: 100 }, { late: 1000, loads: 5 }])("the wait of play, core late by $late ms", { timeout: 800_000 }, async ({ late, loads }) => {
    const entry = await serve(true);
    const all = [];
    for (let i = 0; i < loads; i += 1) all.push(await play(entry, late));
    const count = (f: (r: (typeof all)[number]) => boolean) => all.filter(f).length;
    const total = {
      late, loads,
      waitTimedOut: count((r) => r.wait !== "ok"),
      nothingAskedAtLoad: count((r) => r.atLoad === 0),
      timedOutButNothingAskedAtLoad: count((r) => r.wait !== "ok" && r.atLoad === 0),
      gameDidNotStart: count((r) => !r.button),
      timedOutAndGameStarted: count((r) => r.wait !== "ok" && r.button && r.pending >= 2),
      pageErrors: count((r) => r.errors.length > 0),
      failedRequests: count((r) => r.loads.some((l) => /^(requestfailed|status)/.test(l))),
      navigations: [...new Set(all.map((r) => r.loads.filter((l) => l.startsWith("navigated")).length))],
      console: [...new Set(all.flatMap((r) => r.loads.filter((l) => l.startsWith("console"))))].slice(0, 5),
    };
    process.stdout.write("PROBE " + JSON.stringify(total) + "\n");
    for (const r of all.filter((x) => x.wait !== "ok").slice(0, 3)) process.stdout.write("PROBE-CASE " + JSON.stringify(r) + "\n");
  });
});
