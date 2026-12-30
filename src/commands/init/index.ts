/**
 * `gwen init` command
 *
 * Scaffolds a new GWEN game project in a new directory.
 * Prompts the user for a project name and optional starter modules. The modules every
 * project gets come from a registry preset (`--preset`, default `default`). A preset can name
 * a template: the project is then the `template/` folder of an npm package (see `template.ts`).
 *
 * Generated files, without a template:
 *  - gwen.config.ts             (engine, modules, main scene)
 *  - package.json               (Vite 8, TypeScript 6, oxlint, oxfmt, all scripts)
 *  - tsconfig.json              (strict, bundler moduleResolution)
 *  - oxlint.json                (no-explicit-any: error)
 *  - .oxfmtrc.json              (indent 2, lineWidth 100, singleQuote)
 *  - README.md                  (quick-start guide with controls and commands)
 *  - src/components/Game.ts     (ECS component definitions)
 *  - src/systems/Movement.ts
 *  - src/systems/Input.ts       (with an input module)
 *  - src/systems/Collision.ts
 *  - src/systems/Spawn.ts
 *  - src/systems/Render.ts
 *  - src/scenes/MenuScene.ts    (main scene — push("Game") from a start button)
 *  - src/scenes/GameScene.ts    (scene declaring all systems with useSystem)
 *  - src/scenes/PauseScene.ts   (modal overlay — push("Pause") / back() on Escape, with an input module)
 *  - src/actors/Player.ts       (player actor — defineActor)
 *  - src/actors/Asteroid.ts     (asteroid actor — defineActor)
 *  - src/prefabs/Bullet.ts      (bullet prefab — definePrefab)
 *  - src/prefabs/Player.ts      (player prefab — definePrefab)
 *  - src/prefabs/Asteroid.ts    (asteroid prefab — definePrefab)
 *  - src/plugins/.gitkeep       (placeholder for custom plugins)
 *  - src/assets/.gitkeep        (placeholder for game assets)
 *  - src/utils/.gitkeep         (placeholder for shared helpers)
 *
 * @example
 * ```bash
 * gwen init
 * gwen init my-game
 * gwen init my-game --modules @gwenjs/physics2d,@gwenjs/audio
 * gwen init my-game --preset default
 * ```
 */

import fs from "node:fs/promises";
import path from "node:path";
import { readPackageJSON } from "pkg-types";
import { consola } from "consola";
import { defineCommand } from "citty";
import { logger } from "../../utils/logger.js";
import { isValidName, INVALID_NAME_MESSAGE } from "../../utils/validation.js";
import { getRegistry } from "../../utils/module-registry.js";
import { getLatestNpmVersion } from "../../utils/npm-version.js";
import { findLock } from "../../utils/package-manager.js";
import { stopWithoutTerminal } from "../../utils/prompt.js";
import { DEFAULT_PORT_DEV, ExitCode } from "../../utils/constants.js";
import { parseError } from "../../core/types/guards.js";
import { isFreeFolder, writeTemplateProject } from "./template.js";
import { packageJsonTemplate } from "./templates/package-json.js";
import { tsconfigTemplate } from "./templates/tsconfig.js";
import { oxlintTemplate } from "./templates/oxlint.js";
import { oxfmtTemplate } from "./templates/oxfmt.js";
import { gwenConfigTemplate } from "./templates/gwen-config.js";
import { readmeTemplate } from "./templates/readme.js";
import { componentsTemplate } from "./templates/game/components.js";
import { systemsTemplate } from "./templates/game/systems.js";
import { menuSceneTemplate, pauseSceneTemplate, sceneTemplate } from "./templates/game/scene.js";
import { asteroidActorTemplate, playerActorTemplate } from "./templates/game/actor.js";
import {
  asteroidPrefabTemplate,
  bulletPrefabTemplate,
  playerPrefabTemplate,
} from "./templates/game/prefabs.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Resolve the GWEN version to stamp into scaffolded package.json.
 *
 * Tries the npm registry first (so the generated project always targets the
 * latest published version). Falls back to the CLI's own version when offline.
 */
async function getGwenVersion(): Promise<string> {
  const npmVersion = await getLatestNpmVersion("@gwenjs/core");
  if (npmVersion) return npmVersion;

  try {
    const pkg = await readPackageJSON(new URL("../..", import.meta.url).pathname);
    return pkg.version ?? "1.0.0";
  } catch {
    return "1.0.0";
  }
}

/**
 * Write a file, creating all parent directories as needed.
 *
 * @param filePath - Absolute path to the target file.
 * @param content  - UTF-8 content to write.
 */
async function write(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
}

/** Says that the project is there, and how to start it. */
function printNextSteps(name: string): void {
  const lock = findLock(path.resolve(name));
  const pm = lock?.manager ?? "npm";
  logger.success(`✓ Project "${name}" created successfully.`);
  logger.info("");
  logger.info("  Next steps:");
  logger.info(`    cd ${name}`);
  logger.info(`    ${pm} install`);
  logger.info(`    ${pm} ${pm === "npm" ? "run " : ""}dev`);
  if (!lock?.isAbove) return;
  logger.info("");
  logger.info(`  The game is in the workspace of ${lock.path}.`);
  logger.info(`  If the workspace does not list "${lock.game}" yet, list it before the install.`);
  logger.info("  To keep the game apart, see the docs of gwen init.");
}

// ─── Command ──────────────────────────────────────────────────────────────────

/** Named export consumed by commands/init.ts re-export and tests. */
export const initCommand = defineCommand({
  meta: {
    name: "init",
    description: "Scaffold a new GWEN game project",
  },
  args: {
    name: {
      type: "positional",
      description: "Project directory name",
      required: false,
    },
    modules: {
      type: "string",
      description: "Comma-separated list of optional modules to include (skips interactive prompt)",
      alias: "m",
    },
    preset: {
      type: "string",
      description:
        'Registry preset: the modules to install, or the template to copy (default: "default")',
    },
  },
  async run({ args }) {
    // ── Project name ─────────────────────────────────────────────────────────
    let name = (args.name as string | undefined)?.trim() ?? "";
    const modulesArg = args.modules?.trim();

    if (!name && process.stdin.isTTY) {
      name = (await consola.prompt("Project name:", {
        type: "text",
        default: "my-game",
      })) as string;
      name = name.trim();
      if (!name) {
        logger.error("[GWEN:init] Project name cannot be empty.");
        process.exit(ExitCode.ERROR_VALIDATION);
      }
    }

    if (name && !isValidName(name)) {
      logger.error(`[GWEN:init] Invalid project name: ${INVALID_NAME_MESSAGE}`);
      process.exit(ExitCode.ERROR_VALIDATION);
    }

    // ── Preset and optional module selection ──────────────────────────────────
    const { presets, modules: availableModules } = await getRegistry();
    const byNpm = new Map(availableModules.map((m) => [m.npm, m]));
    const presetArg = (args.preset as string | undefined)?.trim();
    const presetName = presetArg || "default";
    const preset = presets.find((p) => p.name === presetName);

    if (!preset && presetArg) {
      logger.error(
        `[GWEN:init] Unknown preset "${presetArg}". Available: ${presets.map((p) => p.name).join(", ") || "none"}.`,
      );
      process.exit(ExitCode.ERROR_VALIDATION);
    }
    if (!preset) {
      logger.warn(
        `[GWEN:init] The registry has no "${presetName}" preset: no preset module is installed.`,
      );
    }
    // The template of a preset is a whole project: it needs no choice of modules.
    const asksModules = modulesArg === undefined && !preset?.template;
    stopWithoutTerminal(
      "init",
      [...(name ? [] : ["<name>"]), ...(asksModules ? ["--modules <list>"] : [])],
      [
        "gwen init my-game",
        ...(presetArg ? [`--preset ${presetArg}`] : []),
        ...(preset?.template ? [] : ['--modules "@gwenjs/input"']),
      ].join(" "),
    );

    const presetModules = (preset?.modules ?? []).filter((npm) => {
      if (!byNpm.has(npm)) {
        logger.warn(`[GWEN:init] Preset module "${npm}" is not in the registry and is skipped.`);
        return false;
      }
      return true;
    });

    const projectDir = path.join(process.cwd(), name);
    if (preset?.template && !(await isFreeFolder(projectDir))) {
      logger.error(
        `[GWEN:init] "${name}" exists and is not an empty folder. Choose another name, or empty it first.`,
      );
      process.exit(ExitCode.ERROR_VALIDATION);
    }

    let extraModules: string[];
    if (modulesArg !== undefined) {
      extraModules = modulesArg
        ? modulesArg
            .split(",")
            .map((m) => m.trim())
            .filter((m) => {
              if (!byNpm.has(m)) {
                logger.warn(`[GWEN:init] Unknown module "${m}" ignored.`);
                return false;
              }
              return true;
            })
        : [];
    } else if (!asksModules) {
      extraModules = [];
    } else {
      extraModules = (await consola.prompt("Select optional modules:", {
        type: "multiselect",
        options: availableModules
          .filter((m) => !presetModules.includes(m.npm))
          .map((m) => ({
            value: m.npm,
            label: m.displayName,
            hint: m.npm,
          })),
      })) as unknown as string[];
    }

    const modules = [...new Set([...presetModules, ...extraModules])];
    const ranges = Object.fromEntries(
      modules.flatMap((npm) => {
        const range = byNpm.get(npm)?.version;
        return range ? [[npm, range]] : [];
      }),
    );
    const templated = preset?.template;
    if (templated) {
      logger.info(`Fetching the template ${templated.npm}@${templated.version} …`);
      // The GWEN version is a request to npm: only for a module the registry gives no range for.
      const missing = modules.some((npm) => ranges[npm] === undefined);
      const fallback = missing ? `^${await getGwenVersion()}` : "";
      const added = Object.fromEntries(modules.map((npm) => [npm, ranges[npm] ?? fallback]));
      try {
        await writeTemplateProject(templated, { name, projectDir, modules: added });
      } catch (error: unknown) {
        logger.error(
          `[GWEN:init] Could not use the template of the preset "${presetName}": ${parseError(error)}. Nothing was written.`,
        );
        process.exit(ExitCode.ERROR_UNKNOWN);
      }
      printNextSteps(name);
      return;
    }

    // The starter game's Input system needs the `input` service: leave it out without one.
    const input = modules.some((npm) => byNpm.get(npm)?.provides?.includes("input"));

    logger.info(`Creating project in ${projectDir} …`);

    // ── Generate files ────────────────────────────────────────────────────────
    const gwenVersion = await getGwenVersion();

    // Config files (project root)
    await write(
      path.join(projectDir, "package.json"),
      packageJsonTemplate(name, gwenVersion, modules, ranges),
    );
    await write(path.join(projectDir, "tsconfig.json"), tsconfigTemplate());
    await write(path.join(projectDir, "oxlint.json"), oxlintTemplate());
    await write(path.join(projectDir, ".oxfmtrc.json"), oxfmtTemplate());
    await write(path.join(projectDir, "gwen.config.ts"), gwenConfigTemplate(modules));
    await write(path.join(projectDir, "README.md"), readmeTemplate(name, { input }));

    // Game source — components
    await write(path.join(projectDir, "src", "components", "Game.ts"), componentsTemplate());

    // Game source — systems
    const systems = systemsTemplate({ input });
    for (const [filename, content] of Object.entries(systems)) {
      await write(path.join(projectDir, "src", "systems", filename), content);
    }

    // Game source — scenes (the pause scene is opened by a key: only with an input module)
    await write(path.join(projectDir, "src", "scenes", "MenuScene.ts"), menuSceneTemplate());
    await write(path.join(projectDir, "src", "scenes", "GameScene.ts"), sceneTemplate({ input }));
    if (input) {
      await write(path.join(projectDir, "src", "scenes", "PauseScene.ts"), pauseSceneTemplate());
    }

    // Game source — actors
    await write(path.join(projectDir, "src", "actors", "Player.ts"), playerActorTemplate());
    await write(path.join(projectDir, "src", "actors", "Asteroid.ts"), asteroidActorTemplate());

    // Game source — prefabs
    await write(path.join(projectDir, "src", "prefabs", "Bullet.ts"), bulletPrefabTemplate());
    await write(path.join(projectDir, "src", "prefabs", "Player.ts"), playerPrefabTemplate());
    await write(path.join(projectDir, "src", "prefabs", "Asteroid.ts"), asteroidPrefabTemplate());

    // Empty placeholder directories
    for (const dir of ["plugins", "assets", "utils"]) {
      await write(path.join(projectDir, "src", dir, ".gitkeep"), "");
    }

    // ── Done ──────────────────────────────────────────────────────────────────
    printNextSteps(name);
    logger.info("");
    logger.info(
      `  Open http://localhost:${DEFAULT_PORT_DEV} to play the Starfield Shooter landing game.`,
    );
  },
});
