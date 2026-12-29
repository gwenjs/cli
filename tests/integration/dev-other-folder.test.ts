/** `dev({ projectDir })` of the public API, called from another folder than the one of the game. */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { serveFromTests } from "../gwen-server.js";
import { linkModules } from "../link-modules.js";

const GENERATED = fileURLToPath(new URL("../.generated", import.meta.url));

let game: string;
let close: (() => Promise<void>) | undefined;

beforeEach(async () => {
  await fs.mkdir(GENERATED, { recursive: true });
  game = await fs.mkdtemp(path.join(GENERATED, "other-folder-"));
  await linkModules(game);
  await fs.writeFile(path.join(game, "package.json"), '{ "type": "module" }');
});

afterEach(async () => {
  await close?.();
  close = undefined;
  await fs.rm(game, { recursive: true, force: true });
});

it("a game served from another folder runs its own Vite plugin", { timeout: 60_000 }, async () => {
  const plugin = '{ name: "own", transformIndexHtml: (html) => html + "<!-- it ran -->" }';
  await fs.writeFile(
    path.join(game, "gwen.config.ts"),
    `export default { modules: [], vite: { plugins: [${plugin}] } };\n`,
  );

  const server = await serveFromTests(game);
  close = server.close;

  expect(await (await fetch(server.url)).text()).toContain("<!-- it ran -->");
});
