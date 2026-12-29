/** Any command of `gwen` in its own process, from the sources of the cli, to its end. */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin.js", import.meta.url));

export async function runGwen(cwd: string, ...args: string[]) {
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
