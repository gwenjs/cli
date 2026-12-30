/** Any command of `gwen` in its own process, from the sources of the cli, to its end. */

import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { gameFolders } from "@gwenjs/app/resolve";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BIN = fileURLToPath(new URL("../bin.js", import.meta.url));

/** `gwen add` runs a real package manager, which changes the `node_modules` of the workspace. */
function assertNotInCli(cwd: string): void {
  const isCli = (folder: string) => path.relative(ROOT, folder) === "";
  if (gameFolders(cwd).some(isCli)) throw new Error(`${cwd} is in the workspace of the cli`);
}

export async function runGwen(cwd: string, ...args: string[]) {
  if (args[0] === "add") assertNotInCli(cwd);
  const child = spawn(process.execPath, [BIN, ...args], {
    cwd,
    env: { ...process.env, GWEN_CLI_FORCE_JITI: "1", NO_COLOR: "1", COLUMNS: "1000" },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 20_000,
    killSignal: "SIGKILL", // The cli answers SIGTERM with the code 0.
  });
  const [out, error] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);
  return { code: child.exitCode, out, error };
}
