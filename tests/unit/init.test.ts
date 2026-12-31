/**
 * Tests for `gwen init` — verifies that the scaffolded project contains
 * all required files with the correct content.
 *
 * Two test layers:
 *   1. Unit tests for individual template factory functions.
 *   2. Integration tests that run the full `initCommand` in a tmp directory
 *      and assert the generated file tree.
 */

import { DEFAULT_PORT_DEV } from "../../src/utils/constants.js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { runCommand } from "citty";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

// Template functions — imported from src so tests don't require a pre-build.
import { packageJsonTemplate } from "../../src/commands/init/templates/package-json.js";
import { tsconfigTemplate } from "../../src/commands/init/templates/tsconfig.js";
import { oxlintTemplate } from "../../src/commands/init/templates/oxlint.js";
import { oxfmtTemplate } from "../../src/commands/init/templates/oxfmt.js";
import { gwenConfigTemplate } from "../../src/commands/init/templates/gwen-config.js";
import { readmeTemplate } from "../../src/commands/init/templates/readme.js";
import { componentsTemplate } from "../../src/commands/init/templates/game/components.js";
import { systemsTemplate } from "../../src/commands/init/templates/game/systems.js";
import { sceneTemplate } from "../../src/commands/init/templates/game/scene.js";
import {
  bulletPrefabTemplate,
  playerPrefabTemplate,
  asteroidPrefabTemplate,
} from "../../src/commands/init/templates/game/prefabs.js";
import {
  playerActorTemplate,
  asteroidActorTemplate,
} from "../../src/commands/init/templates/game/actor.js";
import { initCommand } from "../../src/commands/init/index.js";
import { getRegistry, type GwenModule } from "../../src/utils/module-registry.js";
import { flags } from "../flags.js";

// ─── Module registry mock ─────────────────────────────────────────────────────

const registryModules = vi.hoisted((): GwenModule[] => [
  {
    name: "physics2d",
    displayName: "Physics 2D",
    description: "Rapier-based 2D physics engine",
    npm: "@gwenjs/physics2d",
    repo: "gwenjs/physics2d",
    website: "",
    category: "Physics",
    type: "official",
    deprecated: false,
    compatibility: { gwen: ">=0.1.0" },
  },
  {
    name: "physics3d",
    displayName: "Physics 3D",
    description: "Rapier-based 3D physics engine",
    npm: "@gwenjs/physics3d",
    repo: "gwenjs/physics3d",
    website: "",
    category: "Physics",
    type: "official",
    deprecated: false,
    compatibility: { gwen: ">=0.1.0" },
  },
  {
    name: "audio",
    displayName: "Audio",
    description: "Web Audio API integration",
    npm: "@gwenjs/audio",
    repo: "gwenjs/audio",
    website: "",
    category: "Audio",
    type: "official",
    deprecated: false,
    compatibility: { gwen: ">=0.1.0" },
  },
  {
    name: "r3f",
    displayName: "React Three Fiber",
    description: "R3F renderer adapter",
    npm: "@gwenjs/r3f",
    repo: "gwenjs/r3f",
    website: "",
    category: "Rendering",
    type: "official",
    deprecated: false,
    compatibility: { gwen: ">=0.1.0" },
  },
  {
    name: "debug",
    displayName: "Debug overlay",
    description: "Performance HUD and inspector",
    npm: "@gwenjs/debug",
    repo: "gwenjs/debug",
    website: "",
    category: "Debug",
    type: "official",
    deprecated: false,
    compatibility: { gwen: ">=0.1.0" },
  },
  {
    name: "input",
    displayName: "Input",
    description: "Input controllers integration",
    npm: "@gwenjs/input",
    repo: "gwenjs/input",
    website: "",
    category: "Input",
    type: "official",
    deprecated: false,
    compatibility: { gwen: "^1.0.0-alpha.0" },
    provides: ["input"],
    version: "^0.1.0",
  },
]);

vi.mock("../../src/utils/module-registry.js", () => ({
  getModules: vi.fn().mockResolvedValue(registryModules),
  getRegistry: vi.fn().mockResolvedValue({
    presets: [{ name: "default", modules: ["@gwenjs/input"] }],
    modules: registryModules,
  }),
}));

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function makeTempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "gwen-init-test-"));
}

async function readJson(filePath: string): Promise<Record<string, unknown>> {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw) as Record<string, unknown>;
}

async function fileExists(filePath: string): Promise<boolean> {
  return fs
    .access(filePath)
    .then(() => true)
    .catch(() => false);
}

// ─── Template unit tests ──────────────────────────────────────────────────────

describe("packageJsonTemplate", () => {
  it("includes Vite 8 in devDependencies", () => {
    const content = packageJsonTemplate("my-game", "1.2.3");
    const pkg = JSON.parse(content) as Record<string, Record<string, string>>;
    expect(pkg.devDependencies?.vite).toMatch(/^\^8\./);
  });

  it("includes TypeScript 6 in devDependencies", () => {
    const content = packageJsonTemplate("my-game", "1.2.3");
    const pkg = JSON.parse(content) as Record<string, Record<string, string>>;
    expect(pkg.devDependencies?.typescript).toMatch(/^\^6\./);
  });

  it("includes oxlint and oxfmt in devDependencies", () => {
    const content = packageJsonTemplate("my-game", "1.2.3");
    const pkg = JSON.parse(content) as Record<string, Record<string, string>>;
    expect(pkg.devDependencies?.oxlint).toBeDefined();
    expect(pkg.devDependencies?.oxfmt).toBeDefined();
  });

  it("includes lint, format, and typecheck scripts", () => {
    const content = packageJsonTemplate("my-game", "1.2.3");
    const pkg = JSON.parse(content) as Record<string, Record<string, string>>;
    expect(pkg.scripts?.lint).toBe("oxlint src/");
    expect(pkg.scripts?.format).toBe("oxfmt src/");
    expect(pkg.scripts?.typecheck).toBe("tsc --noEmit");
    expect(pkg.scripts?.["lint:fix"]).toBeDefined();
    expect(pkg.scripts?.["format:check"]).toBeDefined();
  });

  it("adds no module the caller did not pass", () => {
    const content = packageJsonTemplate("my-game", "1.2.3");
    const pkg = JSON.parse(content) as Record<string, Record<string, string>>;
    expect(pkg.dependencies?.["@gwenjs/renderer-canvas2d"]).toBeUndefined();
    expect(pkg.dependencies?.["@gwenjs/input"]).toBeUndefined();
  });

  it("stamps the registry range of a module instead of the gwen version", () => {
    const content = packageJsonTemplate("my-game", "1.2.3", ["@x/a", "@x/b"], { "@x/a": "~0.4.0" });
    const pkg = JSON.parse(content) as Record<string, Record<string, string>>;
    expect(pkg.dependencies?.["@x/a"]).toBe("~0.4.0");
    expect(pkg.dependencies?.["@x/b"]).toBe("^1.2.3");
  });

  it("stamps extra modules into dependencies", () => {
    const content = packageJsonTemplate("my-game", "1.2.3", ["@gwenjs/physics2d"]);
    const pkg = JSON.parse(content) as Record<string, Record<string, string>>;
    expect(pkg.dependencies?.["@gwenjs/physics2d"]).toBe("^1.2.3");
  });

  it("uses the project name as the package name", () => {
    const content = packageJsonTemplate("awesome-game", "1.0.0");
    const pkg = JSON.parse(content) as { name: string };
    expect(pkg.name).toBe("awesome-game");
  });
});

describe("tsconfigTemplate", () => {
  it("uses moduleResolution: bundler", () => {
    const config = JSON.parse(tsconfigTemplate()) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(config.compilerOptions.moduleResolution).toBe("bundler");
  });

  it("enables strict mode", () => {
    const config = JSON.parse(tsconfigTemplate()) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(config.compilerOptions.strict).toBe(true);
  });

  it("sets noEmit: true", () => {
    const config = JSON.parse(tsconfigTemplate()) as {
      compilerOptions: Record<string, unknown>;
    };
    expect(config.compilerOptions.noEmit).toBe(true);
  });
});

describe("oxlintTemplate", () => {
  it("sets no-explicit-any to error", () => {
    const config = JSON.parse(oxlintTemplate()) as {
      rules: Record<string, unknown>;
    };
    expect(config.rules["no-explicit-any"]).toBe("error");
  });

  it("is valid JSON", () => {
    expect(() => JSON.parse(oxlintTemplate())).not.toThrow();
  });
});

describe("oxfmtTemplate", () => {
  it("is valid JSON", () => {
    expect(() => JSON.parse(oxfmtTemplate())).not.toThrow();
  });

  it("uses 2-space indentation", () => {
    const config = JSON.parse(oxfmtTemplate()) as { indentWidth: number };
    expect(config.indentWidth).toBe(2);
  });
});

describe("gwenConfigTemplate", () => {
  it("registers only the modules it is given and not Canvas2DRenderer", () => {
    const src = gwenConfigTemplate(["@x/a"]);
    expect(src).not.toContain("Canvas2DRenderer");
    expect(src).toContain("import a from '@x/a/module'");
    expect(src).toContain("    a(),");
    expect(src).not.toContain("@gwenjs/input");
    expect(src).not.toContain("InputPlugin");
  });

  it("does not include @gwenjs/core as a module (it is a library, not a Gwen module)", () => {
    const src = gwenConfigTemplate();
    expect(src).not.toContain("@gwenjs/core");
    expect(src).not.toContain("router: AppRouter");
    expect(src).not.toContain("AppRouter");
  });

  it("includes extra modules in the output", () => {
    const src = gwenConfigTemplate(["@gwenjs/physics2d"]);
    expect(src).toContain("@gwenjs/physics2d");
  });

  it("writes no rate: a new game draws at the rate of the screen", () => {
    expect(gwenConfigTemplate()).not.toMatch(/targetFPS|physicsHz|maxCatchupSteps/);
  });

  it("generates valid TypeScript (no unmatched braces)", () => {
    const src = gwenConfigTemplate();
    const opens = (src.match(/\{/g) ?? []).length;
    const closes = (src.match(/\}/g) ?? []).length;
    expect(opens).toBe(closes);
  });
});

describe("bulletPrefabTemplate", () => {
  it("uses definePrefab from @gwenjs/core/actor", () => {
    const src = bulletPrefabTemplate();
    expect(src).toContain("definePrefab");
    expect(src).toContain("@gwenjs/core/actor");
    expect(src).toContain("BulletPrefab");
  });
});

describe("playerPrefabTemplate", () => {
  it("uses definePrefab from @gwenjs/core/actor", () => {
    const src = playerPrefabTemplate();
    expect(src).toContain("definePrefab");
    expect(src).toContain("PlayerPrefab");
  });
});

describe("asteroidPrefabTemplate", () => {
  it("uses definePrefab from @gwenjs/core/actor", () => {
    const src = asteroidPrefabTemplate();
    expect(src).toContain("definePrefab");
    expect(src).toContain("@gwenjs/core/actor");
    expect(src).toContain("AsteroidPrefab");
  });

  it("includes Position, Velocity and AsteroidTag components", () => {
    const src = asteroidPrefabTemplate();
    expect(src).toContain("Position");
    expect(src).toContain("Velocity");
    expect(src).toContain("AsteroidTag");
  });

  it("accepts spawn props for position and velocity", () => {
    const src = asteroidPrefabTemplate();
    for (const prop of ["radius", "speedX", "speedY", "rotSpeed"]) expect(src).toContain(prop);
  });
});

describe("playerActorTemplate", () => {
  it("uses defineActor from @gwenjs/core/actor", () => {
    const src = playerActorTemplate();
    expect(src).toContain("defineActor");
    expect(src).toContain("@gwenjs/core/actor");
    expect(src).toContain("PlayerActor");
  });
});

describe("asteroidActorTemplate", () => {
  it("uses defineActor from @gwenjs/core/actor", () => {
    const src = asteroidActorTemplate();
    expect(src).toContain("defineActor");
    expect(src).toContain("@gwenjs/core/actor");
    expect(src).toContain("AsteroidActor");
  });

  it("wraps AsteroidPrefab", () => {
    const src = asteroidActorTemplate();
    expect(src).toContain("AsteroidPrefab");
    expect(src).toContain("../prefabs/Asteroid");
  });

  it("leaves the position to the prefab init: one place, no transform write", () => {
    const src = asteroidActorTemplate();
    expect(src).not.toContain("useTransform");
    expect(src).not.toContain("setPosition");
  });
});

describe("readmeTemplate", () => {
  it("includes the project name as title", () => {
    const md = readmeTemplate("super-game");
    expect(md).toContain("# super-game");
  });

  it("documents pnpm dev command", () => {
    const md = readmeTemplate("game");
    expect(md).toContain("pnpm dev");
  });

  it("documents controls (arrow keys / WASD)", () => {
    const md = readmeTemplate("game");
    expect(md.toLowerCase()).toContain("arrow");
    expect(md.toLowerCase()).toContain("space");
  });

  it("documents no controls when the game has no input", () => {
    const md = readmeTemplate("game", { input: false });
    expect(md.toLowerCase()).not.toContain("arrow");
    expect(md).not.toContain("Input.ts");
  });

  it("gives the port of gwen dev and says the START menu comes first", () => {
    const md = readmeTemplate("game");
    expect(md).toContain(`http://localhost:${DEFAULT_PORT_DEV}`);
    expect(md).not.toContain("5173");
    expect(md).toContain("START");
  });

  it("names no pause overlay when the game has no input", () => {
    expect(readmeTemplate("game", { input: false }).toLowerCase()).not.toContain("pause");
    expect(readmeTemplate("game").toLowerCase()).toContain("pause");
  });

  it("documents a module as an imported value, not its name", () => {
    const md = readmeTemplate("game");
    expect(md).toContain("import physics2d from '@gwenjs/physics2d/module'");
    expect(md).toContain("physics2d(),");
    expect(md).not.toContain("'@gwenjs/physics2d',");
  });
});

describe("componentsTemplate", () => {
  it("defines Position component", () => {
    expect(componentsTemplate()).toContain("Position");
  });

  it("defines all 7 required components", () => {
    const src = componentsTemplate();
    for (const name of [
      "Position",
      "Velocity",
      "Size",
      "PlayerTag",
      "Shooter",
      "AsteroidTag",
      "BulletTag",
      "Score",
    ]) {
      expect(src, `missing component: ${name}`).toContain(name);
    }
  });
});

describe("systemsTemplate", () => {
  it("omits Input.ts when the game has no input", () => {
    expect(Object.keys(systemsTemplate({ input: false })).sort()).toEqual([
      "Collision.ts",
      "Movement.ts",
      "Render.ts",
      "Spawn.ts",
    ]);
  });

  it("returns all 5 system files", () => {
    const systems = systemsTemplate();
    expect(Object.keys(systems)).toEqual(
      expect.arrayContaining(["Movement.ts", "Input.ts", "Collision.ts", "Spawn.ts", "Render.ts"]),
    );
  });

  it("spawn system uses useActor(AsteroidActor) instead of raw entity creation", () => {
    const { "Spawn.ts": src } = systemsTemplate();
    expect(src).toContain("useActor");
    expect(src).toContain("AsteroidActor");
    expect(src).toContain("@gwenjs/core/actor");
    expect(src).toContain("asteroid.spawn(");
    expect(src).not.toContain("engine.createEntity()");
  });

  it("input system reads keyboard state", () => {
    const { "Input.ts": src } = systemsTemplate();
    expect(src).toContain("useKeyboard");
    expect(src).toContain("Keys.ArrowLeft");
    expect(src).toContain("Keys.Space");
  });

  it("render system uses DOM-based rendering", () => {
    const { "Render.ts": src } = systemsTemplate();
    expect(src).not.toContain("useCanvas2D");
    expect(src).toContain("onRender");
    expect(src).toContain("getElementById");
  });
});

describe("sceneTemplate", () => {
  it("leaves InputSystem out when the game has no input", () => {
    const src = sceneTemplate({ input: false });
    expect(src).not.toContain("InputSystem");
    expect(src).toContain("MovementSystem");
  });

  it("exports GameScene", () => {
    expect(sceneTemplate()).toContain("GameScene");
  });

  it("includes all 5 systems", () => {
    const src = sceneTemplate();
    for (const name of [
      "MovementSystem",
      "InputSystem",
      "CollisionSystem",
      "SpawnSystem",
      "RenderSystem",
    ]) {
      expect(src, `missing system: ${name}`).toContain(name);
    }
  });

  it("scene spawns player via useActor(PlayerActor).spawnOnce()", () => {
    const src = sceneTemplate();
    expect(src).toContain("useActor");
    expect(src).toContain("PlayerActor");
    expect(src).toContain("spawnOnce");
    expect(src).toContain("'@gwenjs/core/actor'");
    expect(src).not.toContain("engine.createEntity()");
  });
});

// ─── Integration tests — full scaffold ───────────────────────────────────────

describe("initCommand scaffold (integration)", () => {
  let tmpDir: string;
  let projectDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    tmpDir = await makeTempDir();
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    projectDir = path.join(tmpDir, "test-game");
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function scaffold(name = "test-game", modules = ""): Promise<void> {
    await runCommand(initCommand, { rawArgs: [name, ...flags({ modules })] });
  }

  /** What the command says after the files. */
  async function nextSteps(): Promise<string> {
    const { logger } = await import("../../src/utils/logger.js");
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    await scaffold();
    const lines = info.mock.calls.map(([line]) => String(line));
    info.mockRestore();
    return lines.slice(lines.indexOf("  Next steps:")).join("\n");
  }

  it.each([
    { from: ".", lockIn: ".", game: "test-game" },
    { from: "games", lockIn: ".", game: "games/test-game" },
    { from: "games", lockIn: "games", game: "games/test-game" },
  ])("in $from of a workspace, with the lock file in $lockIn, says to list $game", async (each) => {
    const { from, lockIn, game } = each;
    await fs.writeFile(path.join(tmpDir, "pnpm-workspace.yaml"), 'packages: ["apps/*"]\n');
    await fs.mkdir(path.join(tmpDir, from), { recursive: true });
    await fs.writeFile(path.join(tmpDir, lockIn, "pnpm-lock.yaml"), "");
    process.chdir(from);
    const lock = path.join(await fs.realpath(tmpDir), lockIn, "pnpm-lock.yaml");

    const steps = await nextSteps();

    expect(steps).toContain("    pnpm install\n");
    expect(steps).toContain(`The game is in the workspace of ${lock}.`);
    expect(steps).toContain(
      `If the workspace does not list "${game}" yet, list it before the install.`,
    );
    expect(steps).toContain("To keep the game apart, see the docs of gwen init.");
  });

  it("does not take the lock file of a folder that is no workspace", async () => {
    await fs.writeFile(path.join(tmpDir, "yarn.lock"), "");

    const steps = await nextSteps();

    expect(steps).toContain("    npm install\n");
    expect(steps).not.toContain("workspace");
  });

  it("creates package.json with Vite 8, TypeScript 6, oxlint, oxfmt", async () => {
    await scaffold();
    const pkg = await readJson(path.join(projectDir, "package.json"));
    const dev = pkg.devDependencies as Record<string, string>;
    expect(dev.vite).toMatch(/^\^8\./);
    expect(dev.typescript).toMatch(/^\^6\./);
    expect(dev.oxlint).toBeDefined();
    expect(dev.oxfmt).toBeDefined();
  });

  it("creates package.json with all required scripts", async () => {
    await scaffold();
    const pkg = await readJson(path.join(projectDir, "package.json"));
    const scripts = pkg.scripts as Record<string, string>;
    expect(scripts.lint).toBeDefined();
    expect(scripts.format).toBeDefined();
    expect(scripts.typecheck).toBeDefined();
    expect(scripts["lint:fix"]).toBeDefined();
    expect(scripts["format:check"]).toBeDefined();
  });

  it("creates tsconfig.json with strict + bundler moduleResolution", async () => {
    await scaffold();
    const tsconfig = await readJson(path.join(projectDir, "tsconfig.json"));
    const opts = tsconfig.compilerOptions as Record<string, unknown>;
    expect(opts.strict).toBe(true);
    expect(opts.moduleResolution).toBe("bundler");
    expect(opts.noEmit).toBe(true);
  });

  it("creates oxlint.json with no-explicit-any error rule", async () => {
    await scaffold();
    const config = await readJson(path.join(projectDir, "oxlint.json"));
    const rules = config.rules as Record<string, unknown>;
    expect(rules["no-explicit-any"]).toBe("error");
  });

  it("creates .oxfmtrc.json", async () => {
    await scaffold();
    expect(await fileExists(path.join(projectDir, ".oxfmtrc.json"))).toBe(true);
    const config = await readJson(path.join(projectDir, ".oxfmtrc.json"));
    expect(config.indentWidth).toBe(2);
  });

  it("creates gwen.config.ts with @gwenjs/input as a module but not Canvas2DRenderer", async () => {
    await scaffold();
    const src = await fs.readFile(path.join(projectDir, "gwen.config.ts"), "utf8");
    expect(src).not.toContain("Canvas2DRenderer");
    expect(src).toContain("@gwenjs/input");
    expect(src).not.toContain("InputPlugin");
    expect(src).not.toContain("AppRouter");
    expect(src).not.toContain("router: AppRouter");
  });

  it("creates README.md with project name and controls", async () => {
    await scaffold();
    const md = await fs.readFile(path.join(projectDir, "README.md"), "utf8");
    expect(md).toContain("# test-game");
    expect(md).toContain("pnpm dev");
    expect(md.toLowerCase()).toContain("space");
  });

  it("creates src/components/Game.ts with all required components", async () => {
    await scaffold();
    const src = await fs.readFile(path.join(projectDir, "src", "components", "Game.ts"), "utf8");
    for (const name of ["Position", "Velocity", "PlayerTag", "AsteroidTag", "BulletTag", "Score"]) {
      expect(src, `missing: ${name}`).toContain(name);
    }
  });

  it("creates all 5 system files (PascalCase)", async () => {
    await scaffold();
    for (const f of ["Movement.ts", "Input.ts", "Collision.ts", "Spawn.ts", "Render.ts"]) {
      expect(
        await fileExists(path.join(projectDir, "src", "systems", f)),
        `missing: src/systems/${f}`,
      ).toBe(true);
    }
  });

  it("creates src/scenes/GameScene.ts with non-empty landing game", async () => {
    await scaffold();
    const src = await fs.readFile(path.join(projectDir, "src", "scenes", "GameScene.ts"), "utf8");
    expect(src).toContain("GameScene");
    expect(src.length).toBeGreaterThan(100);
  });

  /** Every generated file (relative path) whose content names a deleted router API. */
  async function routerNames(): Promise<string[]> {
    const files = await fs.readdir(projectDir, { recursive: true, withFileTypes: true });
    const named: string[] = [];
    for (const file of files.filter((f) => f.isFile())) {
      const full = path.join(file.parentPath, file.name);
      const src = await fs.readFile(full, "utf8");
      if (/(define|use)SceneRouter|AppRouter/.test(src)) {
        named.push(path.relative(projectDir, full));
      }
    }
    return named;
  }

  it.each<[string, string[]]>([
    ["with", ["@gwenjs/input"]],
    ["without", []],
  ])("writes no src/router.ts and no router name %s the input preset", async (_, modules) => {
    vi.mocked(getRegistry).mockResolvedValueOnce({
      presets: [{ name: "default", modules }],
      modules: registryModules,
    });
    await scaffold();
    const written = await fileExists(path.join(projectDir, "src", "systems", "Input.ts"));
    expect({
      input: written,
      router: await fileExists(path.join(projectDir, "src", "router.ts")),
      named: await routerNames(),
    }).toEqual({ input: modules.length > 0, router: false, named: [] });
  });

  it("creates src/actors/Player.ts with PlayerActor", async () => {
    await scaffold();
    const src = await fs.readFile(path.join(projectDir, "src", "actors", "Player.ts"), "utf8");
    expect(src).toContain("PlayerActor");
    expect(src).toContain("defineActor");
  });

  it("writes src/actors/Asteroid.ts", async () => {
    await scaffold();
    const src = await fs.readFile(path.join(projectDir, "src", "actors", "Asteroid.ts"), "utf8");
    expect(src).toContain("AsteroidActor");
    expect(src).toContain("defineActor");
  });

  it("creates src/prefabs/Bullet.ts and src/prefabs/Player.ts", async () => {
    await scaffold();
    expect(await fileExists(path.join(projectDir, "src", "prefabs", "Bullet.ts"))).toBe(true);
    expect(await fileExists(path.join(projectDir, "src", "prefabs", "Player.ts"))).toBe(true);
  });

  it("writes src/prefabs/Asteroid.ts", async () => {
    await scaffold();
    expect(await fileExists(path.join(projectDir, "src", "prefabs", "Asteroid.ts"))).toBe(true);
  });

  it("creates placeholder directories (plugins, assets, utils)", async () => {
    await scaffold();
    for (const dir of ["plugins", "assets", "utils"]) {
      expect(
        await fileExists(path.join(projectDir, "src", dir, ".gitkeep")),
        `missing: src/${dir}/.gitkeep`,
      ).toBe(true);
    }
  });

  it("injects extra modules into gwen.config.ts", async () => {
    await scaffold("test-game", "@gwenjs/physics2d");
    const src = await fs.readFile(path.join(projectDir, "gwen.config.ts"), "utf8");
    expect(src).toContain("@gwenjs/physics2d");
  });

  it("writes each module of gwen.config.ts as an import of its ./module export and a call", async () => {
    await scaffold("test-game", "@gwenjs/physics2d");
    const src = await fs.readFile(path.join(projectDir, "gwen.config.ts"), "utf8");
    expect(src).toBe(`import { defineConfig } from '@gwenjs/app'
import input from '@gwenjs/input/module'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  engine: { maxEntities: 2_000 },
  mainScene: 'Menu',
  modules: [
    input(),
    physics2d(),
  ],
})
`);
  });

  it("handles empty modules string without crash", async () => {
    await expect(scaffold("test-game", "")).resolves.not.toThrow();
    expect(await fileExists(path.join(projectDir, "package.json"))).toBe(true);
  });
});

// ─── Interactive prompt coverage ──────────────────────────────────────────────

describe("initCommand interactive prompts", () => {
  let tmpDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gwen-init-interactive-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  });

  afterEach(async () => {
    Reflect.deleteProperty(process.stdin, "isTTY");
    vi.restoreAllMocks();
    process.chdir(originalCwd);
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("asks for the name of the project in a terminal", async () => {
    const { consola } = await import("consola");
    vi.spyOn(consola, "prompt").mockResolvedValueOnce("asked-game");
    await runCommand(initCommand, { rawArgs: flags({ modules: "" }) });
    expect(await fs.readdir(tmpDir)).toEqual(["asked-game"]);
  });

  it("uses module selection prompt when --modules flag is omitted", async () => {
    const { consola } = await import("consola");
    // Mock prompt: return empty array (no extra modules selected)
    vi.spyOn(consola, "prompt").mockResolvedValueOnce([] as unknown as string);

    await runCommand(initCommand, { rawArgs: ["my-prompted-game"] });

    const exists = await fs
      .access(path.join(tmpDir, "my-prompted-game", "package.json"))
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(true);
    expect(consola.prompt).toHaveBeenCalledWith(
      "Select optional modules:",
      expect.objectContaining({ type: "multiselect" }),
    );
  });
});
