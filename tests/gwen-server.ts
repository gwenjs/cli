/** `gwen dev` and `gwen preview`, compiled as they are published, or `dev()` from the sources, in its own process. */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GWEN_BIN } from "./run-gwen.js";

const API = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const TESTS = fileURLToPath(new URL(".", import.meta.url));

export interface GwenServer {
  url: string;
  /** All that the command printed until now. */
  printed(): string;
  close(): Promise<void>;
}

const START_LIMIT = 20_000;

/**
 * Runs the command in the project `cwd`, until it prints its address. One that prints none is
 * stopped. With no `args`, it asks for a free port. It opens no browser, unless `env` names one.
 */
export async function serveGwen(
  command: "dev" | "preview",
  cwd: string,
  args?: string[],
  env: Record<string, string> = {},
): Promise<GwenServer> {
  const modules = await fs.lstat(path.join(cwd, "node_modules"));
  if (command === "dev" && modules.isSymbolicLink()) {
    throw new Error("this game shares the cache of Vite with others: use linkModules()");
  }
  const asked = args ?? ["--port", String(await freePort())];
  return start(`gwen ${command}`, [GWEN_BIN, command, ...asked], cwd, env);
}

/** Runs `dev({ projectDir })` of the public API, from the folder of the tests. */
export async function serveFromTests(projectDir: string): Promise<GwenServer> {
  const options = JSON.stringify({ projectDir, port: await freePort() });
  const code = `import { createJiti } from "jiti";
const { dev } = await createJiti(${JSON.stringify(API)}).import(${JSON.stringify(API)});
await dev(${options});`;
  const args = ["--import", "jiti/register", "--input-type=module", "--eval", code];
  return start("dev()", args, TESTS);
}

async function start(
  name: string,
  args: string[],
  cwd: string,
  env: Record<string, string> = {},
): Promise<GwenServer> {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, NO_COLOR: "1", BROWSER: "none", ...env },
  });
  const limit = setTimeout(() => child.kill(), START_LIMIT);
  let printed = "";
  const url = await new Promise<string>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      printed += chunk.toString();
      const found = /http:\/\/[\w.]+:\d+\/(\S+\/)?(?=\s)/.exec(printed);
      if (found) resolve(found[0]);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("close", (code) => reject(new Error(`${name} stopped with ${code}: ${printed}`)));
  }).finally(() => clearTimeout(limit));
  return { url, printed: () => printed, close: () => stop(child) };
}

export async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, "listening");
  const address = server.address();
  server.close();
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "close");
  child.kill();
  await closed;
}
