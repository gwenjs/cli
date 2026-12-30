/** The versions of Node that the cli runs on. `bin.js` reads it first: it imports no package. */

import fs from "node:fs";

const manifest: { engines: { node: string } } = JSON.parse(
  fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

/** `engines.node` of the cli. */
export const NODE_RANGE = manifest.engines.node;

/** The range has `^x` parts, which stay in the major version, and `>=x` parts. */
export function isNodeSupported(version: string, range = NODE_RANGE): boolean {
  return range.split("||").some((part) => {
    const lowest = part.trim().replace(/^(\^|>=)/, "");
    const isAfter = version.localeCompare(lowest, "en", { numeric: true }) >= 0;
    return isAfter && (part.includes(">=") || version.split(".")[0] === lowest.split(".")[0]);
  });
}
