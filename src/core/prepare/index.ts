/**
 * Prepare operation — module-first pipeline (RFC-004 / RFC-010).
 *
 * Delegates type generation to GwenApp.prepare() which writes:
 *   .gwen/types/auto-imports.d.ts
 *   .gwen/types/env.d.ts
 *   .gwen/types/scenes.d.ts
 *   .gwen/tsconfig.json
 */

import fs from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import * as path from "node:path";
import { logger, setLogLevel } from "../../utils/logger.js";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { GWEN_INDEX_HTML } from "../../utils/constants.js";
import { isRecord, parseError } from "../types/guards.js";

export interface PrepareOptions {
  /** Project root directory. Defaults to current working directory. */
  projectDir?: string;
  /** Enable detailed logging output */
  verbose?: boolean;
  /** @deprecated No-op — hard-fail on module errors is now always the default. */
  strict?: boolean;
}

export interface PrepareResult {
  /** True if all files were generated successfully */
  success: boolean;
  /** Path to generated .gwen/ directory */
  gwenDir: string;
  /** List of generated file paths */
  files: string[];
  /** List of error messages if generation failed */
  errors: string[];
}

export async function prepare(options: PrepareOptions = {}): Promise<PrepareResult> {
  const projectDir = path.resolve(options.projectDir ?? process.cwd());
  const gwenDir = path.join(projectDir, ".gwen");

  if (options.verbose) {
    setLogLevel({ verbose: true });
  }

  const result: PrepareResult = { success: false, gwenDir, files: [], errors: [] };

  // 1. Resolve config
  let config: Awaited<ReturnType<typeof resolveGwenConfig>>;
  try {
    config = await resolveGwenConfig(projectDir);
  } catch (error) {
    result.errors.push(`Config error: ${parseError(error)}`);
    return result;
  }

  logger.debug(`Output: ${gwenDir}`);

  // 2. Run module setup + write .gwen/
  // Each module is the value the config imports: `resolveGwenConfig` refuses a module name.
  try {
    const app = new GwenApp();
    await app.setupModules(config, { root: projectDir });
    await app.prepare(projectDir);
    await fs.writeFile(path.join(gwenDir, "index.html"), GWEN_INDEX_HTML, "utf-8");
  } catch (error) {
    result.errors.push(`Module setup error: ${parseError(error)}`);
    return result;
  }

  // 3. Collect generated files
  const typesDir = path.join(gwenDir, "types");
  if (existsSync(typesDir)) {
    for (const f of readdirSync(typesDir, { recursive: true }) as string[]) {
      result.files.push(path.join(typesDir, f));
    }
  }
  for (const name of ["tsconfig.json", "index.html"]) {
    const file = path.join(gwenDir, name);
    if (existsSync(file)) result.files.push(file);
  }

  // 4. Patch project tsconfig.json
  try {
    await ensureProjectTsconfig(projectDir);
  } catch (error) {
    logger.warn(`Failed to update tsconfig: ${parseError(error)}`);
  }

  // 5. Patch .gitignore
  try {
    await ensureGitignore(projectDir);
  } catch (error) {
    logger.warn(`Failed to update .gitignore: ${parseError(error)}`);
  }

  result.success = true;
  logger.success(`.gwen/ generated (${result.files.length} files)`);
  return result;
}

/**
 * A project `include` replaces the one of `.gwen/tsconfig.json` (TypeScript does not merge it), so
 * the generated types (auto-import globals) are in the program only if the project lists them.
 */
const TYPES_GLOB = ".gwen/types/**/*.d.ts";

async function ensureProjectTsconfig(projectDir: string): Promise<void> {
  const tsconfigPath = path.join(projectDir, "tsconfig.json");
  const relExtends = "./.gwen/tsconfig.json";

  if (!existsSync(tsconfigPath)) {
    await fs.writeFile(
      tsconfigPath,
      JSON.stringify({ extends: relExtends, include: ["src", "*.ts", TYPES_GLOB] }, null, 2) + "\n",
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

  let patched = false;
  if (tsconfig["extends"] !== relExtends) {
    tsconfig["extends"] = relExtends;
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
}

async function ensureGitignore(projectDir: string): Promise<void> {
  const gitignorePath = path.join(projectDir, ".gitignore");
  const entry = ".gwen/";

  if (!existsSync(gitignorePath)) {
    await fs.writeFile(gitignorePath, `${entry}\nnode_modules/\ndist/\n`, "utf-8");
    return;
  }

  const content = await fs.readFile(gitignorePath, "utf-8");
  if (!content.includes(entry)) {
    await fs.appendFile(gitignorePath, `\n# GWEN generated\n${entry}\n`);
  }
}
