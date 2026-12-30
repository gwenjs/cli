/**
 * "Preview ready at <url>": other repositories wait for this text on the stdout of `gwen preview` before
 * they open the game (Playwright, `wait: { stdout: /Preview ready at/ }`). The real command, on a game
 * that the real `gwen build` made.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { freePort } from "../gwen-server.js";
import { writeModuleGame } from "../module-game.js";
import { runGwen } from "../run-gwen.js";

const BIN = fileURLToPath(new URL("../../bin.js", import.meta.url));
const READY = /Preview ready at/;
/** Less than the time of a test, so that a text that never comes fails on its assertion. */
const LIMIT = 10_000;

let game: string;
let errors: string;
let child: ChildProcess | undefined;

beforeAll(async () => {
  game = await writeModuleGame(
    "export default { modules: [], vite: { preview: { strictPort: true } } };\n",
  );
  errors = path.join(game, "stderr.txt");
  expect((await runGwen(game, "build")).code).toBe(0);
}, 60_000);

afterEach(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, "close");
    child.kill();
    await closed;
  }
  child = undefined;
  await fs.rm(errors, { force: true });
});

afterAll(() => fs.rm(game, { recursive: true, force: true }));

/** The log takes another form in a CI, in a terminal and with colors. */
const PLACES = [
  { place: "a pipe", env: {}, isTerminal: false },
  { place: "a pipe, with colors", env: { FORCE_COLOR: "1" }, isTerminal: false },
  { place: "a pipe, in a CI", env: { CI: "true" }, isTerminal: false },
  { place: "a terminal", env: { TERM: "xterm-256color" }, isTerminal: true },
];

/** Starts `gwen preview`. Its stderr goes in a file: a terminal would mix it with stdout. */
function start(port: number, { env, isTerminal }: (typeof PLACES)[number]) {
  const command = `exec "${process.execPath}" "${BIN}" preview --port ${port} 2>"${errors}"`;
  const inTerminal =
    process.platform === "darwin"
      ? ["-q", "/dev/null", "sh", "-c", command]
      : ["-qec", command, "/dev/null"];
  const { PATH, HOME } = process.env;
  const started = spawn(isTerminal ? "script" : "sh", isTerminal ? inTerminal : ["-c", command], {
    cwd: game,
    // Not the variables of the test: the log looks for a test and for a CI.
    env: { PATH, HOME, BROWSER: "none", GWEN_CLI_FORCE_JITI: "1", ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  child = started;
  return started;
}

/** What the command writes on stdout, up to the text that others wait for, or to its end. */
async function readOut({ stdout }: ReturnType<typeof start>): Promise<string> {
  let out = "";
  const late = setTimeout(() => stdout.destroy(), LIMIT);
  try {
    for await (const chunk of stdout.iterator({ destroyOnReturn: false })) {
      out += String(chunk);
      if (READY.test(out) && out.endsWith("\n")) break;
    }
  } catch {
    // Too late: the text is not there.
  } finally {
    clearTimeout(late);
  }
  return out;
}

describe.each(PLACES)("gwen preview in $place", { timeout: 60_000 }, (place) => {
  it("writes on stdout that it is ready, with an address that answers", async () => {
    const port = await freePort();

    const out = await readOut(start(port, place));

    const [, url = ""] = /Preview ready at (http\S+)/.exec(out) ?? [];
    expect(url, out).toBe(`http://localhost:${port}/`);
    const page = await (await fetch(url)).text();
    expect(page).toBe(await fs.readFile(path.join(game, "dist/index.html"), "utf8"));
  });

  it("stops when the port is taken, names it, and is not ready", async () => {
    const other = createServer().listen(await freePort(), "localhost");
    try {
      await once(other, "listening");
      const address = other.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const command = start(port, place);
      const ended = once(command, "exit");

      const out = await readOut(command);

      expect(out).not.toMatch(READY);
      expect((await ended)[0]).toBe(1);
      const error = await fs.readFile(errors, "utf8");
      expect(error).toContain(`Port ${port} is already in use`);
      expect(error).not.toMatch(READY);
    } finally {
      other.close();
    }
  });
});
