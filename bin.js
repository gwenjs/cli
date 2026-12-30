#!/usr/bin/env node
/**
 * GWEN CLI — bin wrapper
 *
 * Uses jiti to run src/bin.ts directly without a compilation step in dev.
 * In production, dist/bin.js is used.
 */

import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const distBin = path.join(__dirname, "dist", "bin.js");
const isBuilt = !process.env.GWEN_CLI_FORCE_JITI && fs.existsSync(distBin);

const jiti = isBuilt
  ? undefined
  : (await import("jiti")).createJiti(import.meta.url, { interopDefault: true });

/** Dev or GWEN_CLI_FORCE_JITI=1: runs src/<name>.ts via jiti. Production: the compiled dist/<name>.js. */
async function load(name) {
  if (jiti === undefined) return import(new URL(`./dist/${name}.js`, import.meta.url));
  return jiti.import(path.join(__dirname, "src", `${name}.ts`));
}

// Before the command: on another Node, the import of its packages can stop with an error of its own.
const { isNodeSupported, NODE_RANGE } = await load("utils/node-version");
if (!isNodeSupported(process.versions.node)) {
  console.error(
    `gwen needs Node.js ${NODE_RANGE}, and this one is ${process.versions.node}. A command can fail with it.`,
  );
}

// Register jiti as a Node module loader hook
// Not in an `import` line: a Node that does not have it would stop before the message.
const { register } = await import("node:module");
const __require = createRequire(import.meta.url);
const jitiDir = path.dirname(__require.resolve("jiti/package.json"));
const jitiHooksUrl = new URL(`file://${path.join(jitiDir, "lib", "jiti-register.mjs")}`);
register(jitiHooksUrl, import.meta.url);

await load("bin");
