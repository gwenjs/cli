/**
 * The page of a game: `.gwen/index.html`, that `gwen dev` serves and `gwen build` builds. A game of
 * `gwen init` puts a full-screen layer on it, as the renderers do. The layer is measured in Chromium.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { build } from "../../src/index.js";
import { generateGame } from "../generated-game.js";
import { serveGwen } from "../gwen-server.js";
import { linkModules } from "../link-modules.js";
import { serveFolder } from "../static-server.js";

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
  await linkModules(game.dir);
  await fs.writeFile(path.join(game.dir, "src/scenes/MenuScene.ts"), MENU);
  await fs.writeFile(path.join(game.dir, "src/style.css"), style);
  return game.dir;
}

/** Runs `gwen build` and serves its `dist` under `base`. */
async function serveBuild(projectDir: string, base = "/"): Promise<string> {
  const result = await build({ projectDir });
  if (!result.success) throw new Error(`build failed: ${result.errors.join("\n")}`);
  const server = await serveFolder(path.join(projectDir, "dist"), base);
  opened.push(() => server.close());
  return server.url;
}

async function serveDev(projectDir: string): Promise<string> {
  const server = await serveGwen("dev", projectDir);
  opened.push(() => server.close());
  return server.url;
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

describe("the page of gwen build with base './'", () => {
  it("shows the game of gwen init in any folder of a site", TIMES, async () => {
    const dir = await writeGame("");
    const file = path.join(dir, "gwen.config.ts");
    const config = await fs.readFile(file, "utf8");
    await fs.writeFile(file, config.replace("defineConfig({", '$&\n  vite: { base: "./" },'));
    const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" />';
    await fs.mkdir(path.join(dir, "public"));
    await fs.writeFile(path.join(dir, "public/crate.svg"), PICTURE);
    await fs.writeFile(path.join(dir, "src/hero.svg"), PICTURE);
    // `no-inline`: this picture is so small that the build would put it in the script.
    const show = `import hero from "../hero.svg?no-inline";
for (const src of [hero, import.meta.env.BASE_URL + "crate.svg"]) {
  document.documentElement.append(Object.assign(new Image(), { src }));
}
`;
    await fs.writeFile(path.join(dir, "src/scenes/MenuScene.ts"), show + MENU);

    const url = await serveBuild(dir, "/games/mine/");
    const [, script = ""] =
      /<script[^>]* src="([^"]+)"/.exec(await (await fetch(url)).text()) ?? [];
    expect((await fetch(new URL(script, url))).status).toBe(200);

    const page = await open(url, 1280, 720);
    const pictures = () =>
      page.evaluate(() => [...document.images].map(({ src, naturalWidth }) => [src, naturalWidth]));
    await expect.poll(pictures).toEqual([
      [expect.stringMatching(/\/games\/mine\/assets\/hero-.+\.svg$/), 80],
      [`${url}crate.svg`, 80],
    ]);
    const layer = await page.locator("#layer").boundingBox();
    expect(layer).toMatchObject({ width: 1280, height: 720 });
  });
});
