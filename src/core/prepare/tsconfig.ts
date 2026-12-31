/**
 * The `tsconfig.json` of the project. It extends the generated `.gwen/tsconfig.json`, and its
 * `include` has the generated types.
 */

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import * as path from "node:path";
import { logger } from "../../utils/logger.js";
import { isRecord } from "../types/guards.js";

/**
 * A project `include` replaces the one of `.gwen/tsconfig.json` (TypeScript does not merge it), so
 * the generated types (auto-import globals) are in the program only if the project lists them.
 */
const TYPES_GLOB = ".gwen/types/**/*.d.ts";

/** What the project extends. */
const GWEN_TSCONFIG = "./.gwen/tsconfig.json";

/** `entry` names the file of {@link GWEN_TSCONFIG}. The extension is optional for TypeScript. */
const isGwenTsconfig = (projectDir: string, entry: string): boolean => {
  const named = path.resolve(projectDir, entry.replaceAll("\\", "/"));
  return [named, `${named}.json`].includes(path.resolve(projectDir, GWEN_TSCONFIG));
};

/** TypeScript looks for a package with this name. */
const isPackage = (entry: string): boolean => !path.isAbsolute(entry) && !/^\.\.?[\\/]/.test(entry);

/**
 * The paths of an `extends`, and the ones that must be there after `gwen prepare`: ours joins the
 * end of the list, unless it is in it. The last one wins, so the types of GWEN always arrive.
 *
 * @returns `undefined` when `extended` is not a path or a list of paths.
 */
function extendGwen(
  projectDir: string,
  extended: unknown,
): { before: string[]; after: string[] } | undefined {
  const before: string[] = [];
  for (const entry of Array.isArray(extended) ? extended : [extended]) {
    if (typeof entry !== "string" || entry === "") return undefined;
    before.push(entry);
  }
  const after = before.map((entry) =>
    isPackage(entry) && isGwenTsconfig(projectDir, entry) ? GWEN_TSCONFIG : entry,
  );
  if (!after.some((entry) => isGwenTsconfig(projectDir, entry))) after.push(GWEN_TSCONFIG);
  return { before, after };
}

export async function ensureProjectTsconfig(projectDir: string): Promise<void> {
  const tsconfigPath = path.join(projectDir, "tsconfig.json");

  if (!existsSync(tsconfigPath)) {
    await fs.writeFile(
      tsconfigPath,
      JSON.stringify({ extends: GWEN_TSCONFIG, include: ["src", "*.ts", TYPES_GLOB] }, null, 2) +
        "\n",
      "utf-8",
    );
    logger.debug("✅ tsconfig.json created");
    return;
  }

  const raw = await fs.readFile(tsconfigPath, "utf-8");
  let tsconfig: unknown;
  try {
    tsconfig = JSON.parse(raw);
  } catch {
    logger.warn("tsconfig.json is not valid JSON — skipping patch");
    return;
  }
  if (!isRecord(tsconfig)) {
    logger.warn("tsconfig.json is not an object — it is not changed");
    return;
  }

  const paths = extendGwen(projectDir, "extends" in tsconfig ? tsconfig["extends"] : []);
  if (!paths) {
    logger.warn(
      'tsconfig.json: "extends" is not a path or a list of paths — the file is not changed',
    );
    return;
  }

  let patched = false;
  const { before, after } = paths;
  if (after.join() !== before.join()) {
    const isList = Array.isArray(tsconfig["extends"]) || after.length > 1;
    tsconfig["extends"] = isList ? after : GWEN_TSCONFIG;
    patched = true;
  }
  // No `include` key: the project inherits the one of .gwen/tsconfig.json, which lists the types.
  const include: unknown = tsconfig["include"];
  if (Array.isArray(include) && !include.includes(TYPES_GLOB)) {
    tsconfig["include"] = [...include, TYPES_GLOB];
    patched = true;
  }
  if (patched) {
    await fs.writeFile(tsconfigPath, JSON.stringify(tsconfig, null, 2) + "\n", "utf-8");
    logger.debug("✅ tsconfig.json patched to extend .gwen/tsconfig.json and include its types");
  }
  if (before.length > 0 && after.length > before.length) {
    const bases = before.map((base) => `"${base}"`).join(", ");
    logger.info(`tsconfig.json: "extends" has "${GWEN_TSCONFIG}" now, after ${bases}`);
  }
}
