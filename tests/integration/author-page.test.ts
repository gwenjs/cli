/**
 * A game with its own `index.html`: the page that the author sees in `gwen dev` is the page that
 * `gwen build` publishes. Real builds and real servers, loaded in Chromium.
 */

import fs from "node:fs/promises";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { build } from "../../src/index.js";
import { prepare } from "../../src/core/prepare/index.js";
import { serveGwen } from "../gwen-server.js";
import { linkModules } from "../link-modules.js";
import { serveFolder } from "../static-server.js";

const TESTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TIMES = { timeout: 60_000 };
const START = '<script type="module" src="/@gwenjs/gwen-entry"></script>';

/** Each start of the game adds one mark to the page. */
const SCENE = `import { defineScene, onEnter } from "@gwenjs/core/scene";
export default defineScene("Main", () => {
  onEnter(() => {
    document.body.append(Object.assign(document.createElement("i"), { className: "start" }));
  });
});
`;

const HEAD = `<!doctype html>
<html lang="en">
  <head>
    <title>My game</title>
    <link rel="icon" href="./art/icon.svg" />
    <link rel="stylesheet" href="/look.css" />
    <script type="module" src="/src/extra.ts"></script>
  </head>
`;
const page = (body: string) => `${HEAD}  <body>\n    ${body}\n  </body>\n</html>\n`;

/** A script of the author that holds the end of a page, as one that fills an iframe does. */
const WRITER = "<script>document.documentElement.dataset.written = `</body>`;</script>";

const FILES = {
  "package.json": '{ "type": "module" }',
  "src/scenes/Main.ts": SCENE,
  "src/extra.ts": 'document.documentElement.dataset.extra = "ran";\n',
  "look.css": "body { background: rgb(1, 2, 3); }\n",
  "art/icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"><title>my icon</title></svg>\n',
};

let browser: Browser;
const opened: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  browser = await chromium.launch();
});

afterEach(async () => {
  while (opened.length > 0) await opened.pop()?.();
});

afterAll(async () => {
  await browser?.close();
});

/** Writes a game inside the cli tree, with the cli `node_modules` as its installed ones. */
async function writeGame(html?: string, base = "/"): Promise<string> {
  await fs.mkdir(path.join(TESTS, ".generated"), { recursive: true });
  const dir = await fs.mkdtemp(path.join(TESTS, ".generated", "page-"));
  opened.push(() => fs.rm(dir, { recursive: true, force: true }));
  await linkModules(dir);
  const config = `export default { modules: [], vite: { base: ${JSON.stringify(base)} } };\n`;
  const all = { ...FILES, "gwen.config.ts": config, ...(html && { "index.html": html }) };
  for (const [name, text] of Object.entries(all)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), text);
  }
  return dir;
}

async function buildGame(projectDir: string): Promise<string> {
  const result = await build({ projectDir });
  if (!result.success) throw new Error(`build failed: ${result.errors.join("\n")}`);
  return path.join(projectDir, "dist");
}

/** Builds the game and serves its `dist` under `base`, as a host does. */
async function serveBuild(projectDir: string, base: string): Promise<string> {
  const server = await serveFolder(await buildGame(projectDir), base);
  opened.push(() => server.close());
  return server.url;
}

async function serveCommand(command: "dev" | "preview", projectDir: string): Promise<string> {
  const server = await serveGwen(command, projectDir);
  opened.push(() => server.close());
  return server.url;
}

/** Opens a page, and keeps every request and script that fails. */
async function newPage(): Promise<{ page: Page; failures: string[] }> {
  const page = await browser.newPage();
  opened.push(() => page.close());
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (answer) => {
    if (answer.status() >= 400) failures.push(`${answer.status()} ${answer.url()}`);
  });
  return { page, failures };
}

/** What the player gets: the page, and how many times the game started in it. */
const see = (page: Page) =>
  page.evaluate(async () => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href;
    return {
      title: document.title,
      icon: icon ? /<title>(.*)<\/title>/.exec(await (await fetch(icon)).text())?.[1] : undefined,
      background: getComputedStyle(document.body).backgroundColor,
      extra: document.documentElement.dataset["extra"],
      starts: document.querySelectorAll(".start").length,
      written: document.documentElement.dataset["written"],
    };
  });

const AUTHOR = {
  title: "My game",
  icon: "my icon",
  background: "rgb(1, 2, 3)",
  extra: "ran",
  starts: 1,
};
const GENERATED = {
  title: "",
  icon: undefined,
  background: "rgba(0, 0, 0, 0)",
  extra: undefined,
  starts: 1,
};

/** The page becomes `expected`, and is still so when nothing loads any more. */
async function expectPage(page: Page, expected: object): Promise<void> {
  await expect.poll(() => see(page)).toEqual(expected);
  await page.waitForLoadState("networkidle");
  expect(await see(page)).toEqual(expected);
}

describe.each([
  { command: "gwen build", serve: serveBuild },
  { command: "gwen dev", serve: (dir: string) => serveCommand("dev", dir) },
])("the page of the author in $command", ({ serve }) => {
  it.each([
    { name: "with no start script", html: page("<main></main>"), base: "/" },
    { name: "with no start script, under a base", html: page("<main></main>"), base: "/game/" },
    { name: "with the start script, under a base", html: page(START), base: "/game/" },
    {
      name: "with the start script written another way",
      html: page("<script async src='/@gwenjs/gwen-entry' type=module></script>"),
      base: "/",
    },
    { name: "with the start script in a comment", html: page(`<!-- ${START} -->`), base: "/" },
    {
      name: "with </body> in a comment and in a script",
      html: page(`<!-- all goes before </body> -->${WRITER}`),
      base: "/",
      written: "</body>",
    },
    {
      name: "with a script that writes </body>",
      html: page(`<main></main>${WRITER}`),
      base: "/",
      written: "</body>",
    },
    {
      name: "with that script and the start script",
      html: page(`${WRITER}${START}`),
      base: "/",
      written: "</body>",
    },
    {
      name: "with a script after its body",
      html: `${HEAD}<body></body>${WRITER}</html>`,
      base: "/",
      written: "</body>",
    },
    {
      name: "with a script that imports the start of the game",
      html: page('<script type="module">import "/@gwenjs/gwen-entry";</script>'),
      base: "/",
    },
    { name: "with no </body>", html: `${HEAD}<main></main>`, base: "/" },
  ])("starts the game once: $name", TIMES, async ({ html, base, written }) => {
    const { page, failures } = await newPage();
    await page.goto(await serve(await writeGame(html, base), base));
    await expectPage(page, { ...AUTHOR, written });
    expect(failures).toEqual([]);
  });
});

/** What the build writes for a game with no page of its own. Only the name of the script changes. */
const BUILT_PAGE = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>@layer gwen{html,body{height:100%;margin:0}}</style>
    <script type="module" crossorigin src="/assets/index.js"></script>
  </head>
  <body>
  </body>
</html>
`;

describe("the choice of the page", () => {
  it.each(["/", "/game/"])(
    "gwen preview shows the page of the author at %s",
    TIMES,
    async (base) => {
      const dir = await writeGame(page("<main></main>"), base);
      const dist = await buildGame(dir);
      expect(await fs.readFile(path.join(dist, "index.html"), "utf8")).not.toContain("gwen-entry");
      const opening = await newPage();
      const url = await serveCommand("preview", dir);
      await opening.page.goto(url);
      await expectPage(opening.page, AUTHOR);
      expect(opening.failures).toEqual([]);
      expect(new URL(url).pathname).toBe(base);
    },
  );

  it("gwen preview stops when the game has no gwen.config.ts", TIMES, async () => {
    const dir = await writeGame();
    await buildGame(dir);
    await fs.rm(path.join(dir, "gwen.config.ts"));
    await expect(serveCommand("preview", dir)).rejects.toThrow("No gwen.config.ts");
  });

  it(
    "gwen preview prints the address of a game that has a host of the network",
    TIMES,
    async () => {
      const lan = Object.values(networkInterfaces())
        .flat()
        .find((at) => at?.family === "IPv4" && !at.internal)?.address;
      if (lan === undefined) throw new Error("this machine has no network");
      const dir = await writeGame();
      await buildGame(dir);
      const vite = `{ base: "/game/", logLevel: "silent", preview: { host: "${lan}" } }`;
      await fs.writeFile(
        path.join(dir, "gwen.config.ts"),
        `export default { modules: [], vite: ${vite} };\n`,
      );
      const url = new URL(await serveCommand("preview", dir));
      expect([url.hostname, url.pathname]).toEqual([lan, "/game/"]);
      expect((await fetch(url)).status).toBe(200);
    },
  );

  it("with no index.html, the build publishes the page of GWEN", TIMES, async () => {
    const dir = await writeGame();
    const { page, failures } = await newPage();
    await page.goto(await serveBuild(dir, "/"));
    await expectPage(page, GENERATED);
    expect(failures).toEqual([]);
    const dist = path.join(dir, "dist");
    expect((await fs.readdir(dist)).sort()).toEqual(["assets", "gwen-manifest.json", "index.html"]);
    const html = await fs.readFile(path.join(dist, "index.html"), "utf8");
    expect(html.replace(/index-[\w-]+\.js/, "index.js")).toBe(BUILT_PAGE);
  });

  // `at` is where the host puts the game: with a relative base, the build does not know it.
  it.each([
    { base: "./", at: "/games/mine/", script: "./assets/index.js" },
    { base: "", at: "/games/mine/", script: "./assets/index.js" },
    { base: "/games/mine/", at: "/games/mine/", script: "/games/mine/assets/index.js" },
  ])("the page of GWEN starts the game in a folder, with base '$base'", TIMES, async (each) => {
    const dir = await writeGame(undefined, each.base);
    const { page, failures } = await newPage();
    const answers: string[] = [];
    page.on("response", (answer) => answers.push(new URL(answer.url()).pathname));
    await page.goto(await serveBuild(dir, each.at));

    await page.waitForLoadState("networkidle");
    expect(failures).toEqual([]);
    await expectPage(page, GENERATED);
    expect(answers).toContainEqual(expect.stringMatching(/^\/games\/mine\/assets\/.+\.wasm$/));
    const html = await fs.readFile(path.join(dir, "dist/index.html"), "utf8");
    const built = BUILT_PAGE.replace("/assets/index.js", each.script);
    expect(html.replace(/index-[\w-]+\.js/, "index.js")).toBe(built);
  });

  it("gwen build takes the page of the author from the root of Vite", TIMES, async () => {
    const dir = await writeGame();
    // Vite reads `root` from the folder of the process: a full address stays in this game.
    const root = JSON.stringify(path.join(dir, "web"));
    const config = `export default { modules: [], vite: { root: ${root} } };\n`;
    await fs.writeFile(path.join(dir, "gwen.config.ts"), config);
    await fs.mkdir(path.join(dir, "web"));
    await fs.writeFile(path.join(dir, "web/index.html"), "<title>Mine</title><main></main>");

    const html = await fs.readFile(path.join(await buildGame(dir), "index.html"), "utf8");

    expect(html).toContain("<title>Mine</title>");
  });

  it("gwen dev adds no second start script to a page that has one", TIMES, async () => {
    const url = await serveCommand("dev", await writeGame(page(START)));
    const html = await (await fetch(url)).text();
    expect(html.match(/<script[^>]*gwen-entry[^>]*>/g)).toHaveLength(1);
  });

  it("gwen dev follows an index.html that comes and goes", TIMES, async () => {
    const dir = await writeGame();
    const url = await serveCommand("dev", dir);
    const { page: tab } = await newPage();
    await tab.goto(url);
    await expectPage(tab, GENERATED);

    // Vite reloads an open page when this file changes, and that would cut the next load.
    await tab.goto("about:blank");
    await fs.writeFile(path.join(dir, "index.html"), page("<main></main>"));
    await tab.goto(url);
    await expectPage(tab, AUTHOR);

    await tab.goto("about:blank");
    await fs.rm(path.join(dir, "index.html"));
    await tab.goto(url);
    await expectPage(tab, GENERATED);
  });

  it("each game of these tests has its own cache of Vite", TIMES, async () => {
    const dir = await writeGame();
    const { page: tab } = await newPage();
    await tab.goto(await serveCommand("dev", dir));
    await expectPage(tab, GENERATED);
    const cache = await fs.realpath(path.join(dir, "node_modules/.vite"));
    expect(path.relative(await fs.realpath(dir), cache)).toBe(path.join("node_modules", ".vite"));
  });

  it("prepare and build leave the file of the author as it is", TIMES, async () => {
    const html = page("<main></main>");
    const dir = await writeGame(html);
    expect((await prepare({ projectDir: dir })).success).toBe(true);
    await buildGame(dir);
    expect(await fs.readFile(path.join(dir, "index.html"), "utf8")).toBe(html);
  });
});
