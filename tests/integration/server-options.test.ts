/**
 * `--port` and `--open`: what the command line says wins over the config of the game, and the config of
 * the game wins over the default of the command. The real commands, and the address that answers.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freePort, serveGwen } from "../gwen-server.js";
import { linkModules } from "../link-modules.js";

const TESTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TIMES = { timeout: 60_000 };
/** More than the start of a browser takes, once the address is printed. */
const BROWSER_START = 2_000;

let game: string;
let opened: string;
let close: (() => Promise<void>) | undefined;

beforeEach(async () => {
  await fs.mkdir(path.join(TESTS, ".generated"), { recursive: true });
  game = await fs.mkdtemp(path.join(TESTS, ".generated", "options-"));
  opened = path.join(game, "opened.txt");
  await linkModules(game);
  await fs.mkdir(path.join(game, "dist"));
  await fs.writeFile(path.join(game, "dist/index.html"), "<title>built</title>");
  await fs.writeFile(path.join(game, "package.json"), '{ "type": "module" }');
  // Vite runs a browser that is a `.js` file with Node, and gives it the address last.
  await fs.writeFile(
    path.join(game, "browser.js"),
    `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(opened)}, process.argv.at(-1));\n`,
  );
});

afterEach(async () => {
  await close?.();
  close = undefined;
  await fs.rm(game, { recursive: true, force: true });
});

const writeVite = (vite: string) =>
  fs.writeFile(
    path.join(game, "gwen.config.ts"),
    `export default { modules: [], vite: ${vite} };\n`,
  );
const configure = (vite: object) => writeVite(JSON.stringify(vite));

/** Runs the command, and gives the address that it prints and that answers. */
async function serve(command: "dev" | "preview", args: string[]): Promise<URL> {
  const server = await serveGwen(command, game, args, { BROWSER: path.join(game, "browser.js") });
  close = server.close;
  expect((await fetch(server.url)).status).toBe(200);
  return new URL(server.url);
}

/** The address given to the browser, or nothing when none was started. */
const openedAddress = () => fs.readFile(opened, "utf8").catch(() => undefined);

describe.each([
  { command: "dev" as const, section: "server", first: 3000 },
  { command: "preview" as const, section: "preview", first: 4173 },
])("the port of gwen $command", ({ command, section, first }) => {
  it("is the one of --port, before the one of the game", TIMES, async () => {
    const [asked, written] = [await freePort(), await freePort()];
    await configure({ [section]: { port: written } });
    expect((await serve(command, ["--port", String(asked)])).port).toBe(String(asked));
  });

  it("is the one of --port, before a late plugin of the game", TIMES, async () => {
    const [asked, written] = [await freePort(), await freePort()];
    const handler = `() => ({ ${section}: { port: ${written} } })`;
    await writeVite(
      `{ plugins: [{ name: "late", config: { order: "post", handler: ${handler} } }] }`,
    );
    expect((await serve(command, ["--port", String(asked)])).port).toBe(String(asked));
  });

  it("is the one of the game with no --port", TIMES, async () => {
    const written = await freePort();
    await configure({ [section]: { port: written } });
    expect((await serve(command, [])).port).toBe(String(written));
  });

  it("is the default one when nobody chooses", TIMES, async () => {
    await configure({});
    // Vite takes the next port when another program has this one.
    const port = Number((await serve(command, [])).port);
    expect(port).toBeGreaterThanOrEqual(first);
    expect(port).toBeLessThan(first + 100);
  });

  it.each(["abc", "1023", "65536", ""])("--port %j stops the command", TIMES, async (port) => {
    await configure({ [section]: { port: await freePort() } });
    const stopped = serve(command, [`--port=${port}`]);
    await expect(stopped).rejects.toThrow("stopped with 4: ");
    await expect(stopped).rejects.toThrow("Port must be between 1024 and 65535");
  });
});

describe("the browser of gwen dev", () => {
  it.each([
    { args: ["--open"], open: false, page: "/" },
    { args: ["--open"], open: "/about.html", page: "/about.html" },
    { args: [], open: true, page: "/" },
  ])("opens with $args and `open: $open` in the game", TIMES, async ({ args, open, page }) => {
    await configure({ server: { port: await freePort(), open } });
    const { origin } = await serve("dev", args);
    await expect.poll(openedAddress, { timeout: 10_000 }).toBe(origin + page);
  });

  it.each([
    { args: ["--no-open"], server: { open: true } },
    { args: [], server: {} },
  ])("stays closed with $args and $server in the game", TIMES, async ({ args, server }) => {
    await configure({ server: { ...server, port: await freePort() } });
    await serve("dev", args);
    await new Promise((resolve) => setTimeout(resolve, BROWSER_START));
    expect(await openedAddress()).toBeUndefined();
  });
});
