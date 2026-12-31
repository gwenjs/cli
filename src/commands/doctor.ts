/**
 * `gwen doctor` command.
 *
 * Runs a suite of health checks against the current project and reports
 * the results. Exits with code 1 if any check fails.
 *
 * Checks performed:
 *  1. Node.js version  — must be in the `engines` of the package.json of the cli
 *  2. gwen.config.ts   — must exist in cwd
 *  3. gwen.config.ts   — must parse with module-first rules
 *  4. Packages of the modules — installed, in one copy and in the range that each module asks for
 *  5. WASM binary      — every WASM file the installed @gwenjs/core exports must exist
 *  6. Contract requirements — the modules install, the ones a kit brings too, and every hard
 *     service of a module has a provider among them
 *
 * @example
 * ```bash
 * gwen doctor
 * ```
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { AppErrorCodes, GwenPackageError } from "@gwenjs/app/resolve";
import { defineCommand } from "citty";
import { endCommand } from "../utils/end.js";
import { logger } from "../utils/logger.js";
import { loadGwenConfig } from "../core/config.js";
import { loadProject, type LoadedProject } from "../core/app-context.js";
import { checkPackages, isTold, readSlots, slotsOff } from "../core/package-check.js";
import { parseError } from "../core/types/guards.js";
import { getModules } from "../utils/module-registry.js";
import { isNodeSupported, NODE_RANGE } from "../utils/node-version.js";
import { analyseRequirements } from "../utils/requirements.js";

/**
 * Describes a single project health check.
 */
export interface HealthCheck {
  /** Human-readable name shown in the doctor output. */
  name: string;
  /**
   * Executes the check and returns a result object.
   *
   * @param project - The game, loaded once for all the checks: a load runs each `setup`.
   * @returns `{ ok: true, message }` on success, `{ ok: false, message }` on
   *          failure where `message` describes the finding.
   */
  run(project?: Promise<LoadedProject>): Promise<{ ok: boolean; message: string }>;
}

const NOT_LOADED = "not checked, gwen.config.ts is absent or does not load";

/** The `.wasm` targets of the `exports` of a package.json, as written there. */
function wasmTargets(manifest: unknown): string[] {
  if (typeof manifest !== "object" || manifest === null || !("exports" in manifest)) return [];
  const { exports } = manifest;
  if (typeof exports !== "object" || exports === null) return [];
  return Object.entries(exports).flatMap(([key, target]) =>
    key.endsWith(".wasm") && typeof target === "string" ? [target] : [],
  );
}

/**
 * Built-in health checks exported for testing.
 */
export const CHECKS: HealthCheck[] = [
  {
    name: "Node.js version",
    async run() {
      const { node } = process.versions;
      const ok = isNodeSupported(node);
      return { ok, message: ok ? `v${node}` : `v${node} — Node.js ${NODE_RANGE} is required` };
    },
  },
  {
    name: "gwen.config.ts exists",
    async run() {
      const configPath = path.join(process.cwd(), "gwen.config.ts");
      if (fs.existsSync(configPath)) {
        return { ok: true, message: configPath };
      }
      return {
        ok: false,
        message: `Not found at ${configPath} — run 'gwen init' to create a project`,
      };
    },
  },
  {
    name: "gwen.config.ts parses",
    async run() {
      try {
        const loaded = await loadGwenConfig(process.cwd());
        return {
          ok: true,
          message: loaded.configPath,
        };
      } catch (error: unknown) {
        return {
          ok: false,
          message: parseError(error),
        };
      }
    },
  },
  {
    name: "packages of the modules",
    async run(project = loadProject(process.cwd())) {
      const { app, config, error } = await project;
      const { problems, commands } = await checkPackages(await project, process.cwd());
      if (problems.length > 0) {
        const repair = commands.length > 0 ? ["To repair, run:"] : [];
        const lines = [...problems, ...repair, ...commands.map((each) => `  ${each}`)];
        return { ok: false, message: lines.join("\n    ") };
      }
      if (config === undefined) return { ok: false, message: NOT_LOADED };
      const count = app.modules.length || config.modules.length;
      if (count === 0) return { ok: true, message: "the game has no module to check" };
      // The error of a package comes after a look at each one, the one of a `setup` too.
      if (error !== undefined && !(error instanceof GwenPackageError) && app.modules.length === 0) {
        return { ok: false, message: "not checked, the modules do not load" };
      }
      const lines = [
        `${count} module(s) checked`,
        ...(await slotsOff(await project, process.cwd())),
      ];
      return { ok: true, message: lines.join("\n    ") };
    },
  },
  {
    name: "WASM binary",
    async run() {
      // The package says where its WASM files are, through its `exports`: ask the copy the
      // project installed, not the one of the cli.
      const cwd = process.cwd();
      let manifestPath: string;
      try {
        manifestPath = createRequire(path.join(cwd, "package.json")).resolve(
          "@gwenjs/core/package.json",
        );
      } catch (error: unknown) {
        const code = error instanceof Error && "code" in error ? error.code : undefined;
        if (code === "MODULE_NOT_FOUND") {
          return {
            ok: false,
            message: `@gwenjs/core is not installed in ${cwd} — run your package manager install`,
          };
        }
        if (code === "ERR_PACKAGE_PATH_NOT_EXPORTED") {
          return {
            ok: false,
            message:
              "this version of @gwenjs/core does not say where its WASM is — update @gwenjs/core",
          };
        }
        const detail =
          code === undefined ? parseError(error) : `${String(code)}: ${parseError(error)}`;
        return { ok: false, message: `cannot resolve @gwenjs/core from ${cwd} — ${detail}` };
      }
      const targets = wasmTargets(JSON.parse(fs.readFileSync(manifestPath, "utf8")));
      if (targets.length === 0) {
        return {
          ok: false,
          message: `the @gwenjs/core installed in ${cwd} exports no WASM file — update @gwenjs/core`,
        };
      }
      const root = path.dirname(manifestPath);
      // An empty file is as good as none: the engine cannot load it.
      const missing = targets.filter((target) => {
        const file = path.join(root, target);
        return !fs.existsSync(file) || fs.statSync(file).size === 0;
      });
      if (missing.length > 0) {
        return {
          ok: false,
          message: `@gwenjs/core WASM files missing or empty: ${missing.join(", ")} — reinstall @gwenjs/core (run your package manager install)`,
        };
      }
      return { ok: true, message: targets.join(", ") };
    },
  },
  {
    name: "contract requirements satisfied",
    async run(project = loadProject(process.cwd())) {
      const { app, config, error } = await project;
      if (config === undefined) return { ok: false, message: NOT_LOADED };
      const lines: string[] = [];
      if (error !== undefined) {
        const code = error instanceof Error && "code" in error ? error.code : undefined;
        // This one comes after every `setup`, and the registry knows which package to add. When a
        // `setup` throws, the next ones do not run: a missing service could be a false report.
        if (code !== AppErrorCodes.SERVICE_PROVIDER_MISSING) {
          if (isTold(await project)) {
            return { ok: false, message: "not checked, the packages above come first" };
          }
          // Behind the package of a slot, a module can refuse its options.
          const { thrown } = await readSlots(await project, process.cwd());
          const errors = thrown === undefined ? [error] : [error, thrown];
          return { ok: false, message: errors.map(parseError).join("\n    ") };
        }
        lines.push(parseError(error));
      }
      const configured = app.modules.map(({ name }) => name);
      if (configured.length === 0) {
        return { ok: true, message: "the game has no module to check" };
      }
      // A `setup` can add a plugin that the registry does not know.
      const added = new Set<string>(app.pluginDeclarations.flatMap((each) => each.provides ?? []));
      const registry = await getModules();
      for (const entry of registry.filter((m) => configured.includes(m.npm))) {
        for (const { service, providers } of analyseRequirements(entry, configured, registry)
          .unmet) {
          if (added.has(service)) continue;
          lines.push(
            `${entry.npm} requires service "${service}" (provided by ${providers
              .map((p) => p.npm)
              .join(", ")})`,
          );
        }
      }
      return lines.length === 0
        ? { ok: true, message: `${configured.length} module(s) checked` }
        : { ok: false, message: lines.join("\n    ") };
    },
  },
];

/** Named export consumed by bin.ts and tests. */
export const doctorCommand = defineCommand({
  meta: {
    name: "doctor",
    description: "Check project health",
  },
  async run() {
    logger.info("Running GWEN project health checks…\n");

    let allOk = true;
    const project = loadProject(process.cwd());

    for (const check of CHECKS) {
      const result = await check.run(project);
      if (result.ok) {
        logger.success(`✓ ${check.name}: ${result.message}`);
      } else {
        logger.error(`✗ ${check.name}: ${result.message}`);
        allOk = false;
      }
    }

    if (!allOk) {
      logger.error("\nSome checks failed — resolve the issues above and re-run gwen doctor.");
      process.exit(1);
    }

    logger.success("\nAll checks passed ✓");
    // The `setup` of a module can leave a timer, which would keep the command alive.
    endCommand();
  },
});
