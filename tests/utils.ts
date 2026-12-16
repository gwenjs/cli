/**
 * Test utilities and helpers
 */

import fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Create temporary directory for tests
 */
export function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "gwen-cli-test-"));
}

/**
 * Make a package the cli has installed an installed package of the project in `dir`:
 * `<dir>/node_modules/<name>` links to the cli's own `node_modules/<name>`.
 * Removing `dir` removes the link, not the package.
 */
export function linkInstalledPackage(dir: string, name: string): void {
  const source = fileURLToPath(new URL(`../node_modules/${name}`, import.meta.url));
  const target = path.join(dir, "node_modules", ...name.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.symlinkSync(fs.realpathSync(source), target, "dir");
}

/**
 * Write configuration file to directory
 */
export function writeConfig(dir: string, config: string, filename: string): void {
  fs.writeFileSync(path.join(dir, filename), config, "utf-8");
}

/**
 * Minimal valid GWEN config for testing
 */
export const MINIMAL_CONFIG = `
export default {
  engine: {
    maxEntities: 1000,
    targetFPS: 60,
  },
};
`;

/**
 * Full GWEN config for testing
 */
export const FULL_CONFIG = `
export default {
  engine: {
    maxEntities: 5000,
    targetFPS: 120,
    debug: false,
  },
  html: {
    title: 'Test Game',
    background: '#1a1a1a',
  },
  plugins: [],
};
`;
