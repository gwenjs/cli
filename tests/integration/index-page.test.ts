/**
 * The page of a game: `.gwen/index.html`, that `gwen dev` serves and `gwen build` builds. A game of
 * `gwen init` puts a full-screen layer on it, as the renderers do. The layer is measured in Chromium.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { build } from "../../src/index.js";
import { generateGame } from "../generated-game.js";
import { serveFolder } from "../static-server.js";

const CLI = fileURLToPath(new URL("../..", import.meta.url));
const TIMES = { timeout: 30_000 };

/** What a renderer does when it mounts: a root in the flow, and layers that fill the root. */
const MENU = `import "../style.css";
import { defineScene, onEnter } from "@gwenjs/core/scene";

export const MenuScene = defineScene("Menu", () => {
  onEnter(() => {
    document.body.style.position = "relative";
    const layer = document.createElement("canvas");
    layer.id = "layer";
    Object.assign(layer.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
    document.body.append(layer);
  });
});
`;

/** One rule for each way to write a style that is weaker than, or equal to, `html, body`. */
const OWN_STYLE = `
html { margin: 5px; }
* { margin: 12px; }
@layer base { body { height: 300px; } }
`;

let browser: Browser;
const pages: Page[] = [];
const opened: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  browser = await chromium.launch();
});

afterEach(async () => {
  while (pages.length > 0) await pages.pop()?.context().close();
});

afterAll(async () => {
  while (opened.length > 0) await opened.pop()?.();
  await browser?.close();
});

/** Scaffolds a game with this `src/style.css`. The project reads the cli `node_modules`. */
async function writeGame(style: string): Promise<string> {
  const game = await generateGame({ input: false });
  opened.push(() => game.dispose());
  await fs.symlink(path.join(CLI, "node_modules"), path.join(game.dir, "node_modules"), "dir");
  await fs.writeFile(path.join(game.dir, "src/scenes/MenuScene.ts"), MENU);
  await fs.writeFile(path.join(game.dir, "src/style.css"), style);
  return game.dir;
}

/** Runs `gwen build` and serves its `dist`. */
async function serveBuild(projectDir: string): Promise<string> {
  const result = await build({ projectDir });
  if (!result.success) throw new Error(`build failed: ${result.errors.join("\n")}`);
  const server = await serveFolder(path.join(projectDir, "dist"));
  opened.push(() => server.close());
  return server.url;
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, "listening");
  const address = server.address();
  server.close();
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

/** Runs `gwen dev` in its own process, until it prints its address. */
async function serveDev(cwd: string): Promise<string> {
  const child = spawn(
    process.execPath,
    [path.join(CLI, "bin.js"), "dev", "--port", String(await freePort())],
    { cwd, env: { ...process.env, GWEN_CLI_FORCE_JITI: "1", NO_COLOR: "1" } },
  );
  opened.push(() => stop(child));
  return new Promise((resolve, reject) => {
    let printed = "";
    const read = (chunk: Buffer) => {
      printed += chunk.toString();
      const url = /http:\/\/localhost:\d+\//.exec(printed);
      if (url) resolve(url[0]);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("close", () => reject(new Error(`gwen dev stopped: ${printed}`)));
  });
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "close");
  child.kill();
  await closed;
}

async function open(url: string, width: number, height: number, isMobile = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, isMobile });
  const page = await context.newPage();
  pages.push(page);
  await page.goto(url);
  await page.waitForSelector("#layer", { state: "attached" });
  return page;
}

/** The place of the layer in the window, and the size of what can be scrolled. */
const measure = (page: Page) =>
  page.evaluate(() => {
    const layer = document.getElementById("layer")?.getBoundingClientRect();
    const { scrollWidth, scrollHeight } = document.documentElement;
    return {
      layer: [layer?.x, layer?.y, layer?.width, layer?.height],
      scroll: [scrollWidth, scrollHeight],
    };
  });

const full = (width: number, height: number) => ({
  layer: [0, 0, width, height],
  scroll: [width, height],
});

describe.each([
  { command: "gwen build", serve: serveBuild },
  { command: "gwen dev", serve: serveDev },
])("the page of $command", ({ serve }) => {
  let url: string;
  let styledUrl: string;
  beforeAll(async () => {
    url = await serve(await writeGame(""));
    styledUrl = await serve(await writeGame(OWN_STYLE));
  }, 240_000);

  it("gives a layer the whole window, and follows its size", TIMES, async () => {
    const page = await open(url, 1280, 720);
    await expect.poll(() => measure(page)).toEqual(full(1280, 720));

    await page.setViewportSize({ width: 900, height: 500 });
    await expect.poll(() => measure(page)).toEqual(full(900, 500));
  });

  it("is as wide as a phone, not as a desktop page made small", TIMES, async () => {
    const page = await open(url, 390, 844, true);
    await expect.poll(() => measure(page)).toEqual(full(390, 844));
  });

  it("leaves the last word to the CSS of the game, however weak its rules", TIMES, async () => {
    const page = await open(styledUrl, 1280, 720);
    const read = () =>
      page.evaluate(() => {
        const html = getComputedStyle(document.documentElement);
        const body = getComputedStyle(document.body);
        return { html: html.margin, body: body.margin, height: body.height };
      });
    await expect.poll(read).toEqual({ html: "5px", body: "12px", height: "300px" });
  });
});

// `gwen dev` names the charset itself. A host of static files often does not.
describe("the page of gwen build on a server that names no charset", () => {
  it("is read as UTF-8", TIMES, async () => {
    const page = await open(await serveBuild(await writeGame("")), 1280, 720);
    expect(await page.evaluate(() => document.characterSet)).toBe("UTF-8");
  });
});
