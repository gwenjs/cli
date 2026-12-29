/** `gwen info` and `gwen info --json`: the real command, in a game that lists a kit. */

import fs from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { writeModuleGame } from "../module-game.js";
import { runGwen } from "../run-gwen.js";

const define = (body: string, imports = "") =>
  `import { defineGwenModule } from "@gwenjs/kit/module";\n${imports}export default defineGwenModule({ ${body}, setup() {} });\n`;

const PACKAGES = {
  "@me/pad": define('meta: { name: "@me/pad" }, defaults: { players: 1 }'),
  "@me/weather": define('meta: { name: "@me/weather" }, defaults: { rain: { heavy: false } }'),
  "@me/sky": define(
    'meta: { name: "@me/sky" }, modules: () => ({ weather: weather({ winds: ["north", "south"] }) })',
    'import weather from "@me/weather/module";\n',
  ),
  "@me/platformer": define(
    `meta: { name: "@me/platformer" },
  defaults: { gravity: 981, lives: 3, layers: { a: { b: 2 } } },
  modules: (options) => ({
    physics2d: physics2d({ gravity: { x: 0, y: options.gravity } }),
    sky: sky(),
  })`,
    'import physics2d from "@gwenjs/physics2d/module";\nimport sky from "@me/sky/module";\n',
  ),
};
const CONFIG = `import pad from "@me/pad/module";
import platformer from "@me/platformer/module";
export default {
  modules: [pad({ players: 2 }), platformer({ gravity: 900, layers: { "a.b": 1 } })],
  vite: { base: "/play/" },
};
`;

let game: string;

afterEach(() => fs.rm(game, { recursive: true, force: true }));

describe("gwen info", { timeout: 60_000 }, () => {
  it("shows the tree of the modules, their final options and who gave each one", async () => {
    game = await writeModuleGame(CONFIG, PACKAGES);

    const { code, out, error } = await runGwen(game, "info");

    expect({ code, error }).toEqual({ code: 0, error: "" });
    // The options of physics2d that the kit does not give are the ones of its package.
    const lines = out.split("\n").filter((line) => !/^ {3}│ {7}(?!gravity)/.test(line));
    expect(lines.slice(1, lines.indexOf("Config") + 1).join("\n")).toBe(`
Modules
├─ @me/pad
│       players: 2  (game)
└─ @me/platformer
   │    gravity: 900  (game)
   │    lives: 3  (default)
   │    layers.a.b: 2  (default)
   │    layers."a.b": 1  (game)
   ├─ @gwenjs/physics2d
   │       gravity.x: 0  (module @me/platformer)
   │       gravity.y: 900  (module @me/platformer)
   └─ @me/sky
      └─ @me/weather
              rain.heavy: false  (default)
              winds: ["north","south"]  (module @me/sky)

Config`);
  });

  it("shows the file and the rest of the config", async () => {
    game = await writeModuleGame(CONFIG, PACKAGES);

    const { out } = await runGwen(game, "info");

    const lines = out.split("\n");
    expect(lines[0]).toBe(`${game}/gwen.config.ts`);
    expect(lines.slice(lines.indexOf("Config"))).toEqual(
      expect.arrayContaining(['  engine.variant: "physics2d"', '  vite.base: "/play/"']),
    );
  });

  it("shows what JSON cannot say as a text", async () => {
    game = await writeModuleGame(`class Watcher { files = ["a"]; }
const plugin = {
  name: "own", transform: () => null, watcher: new Watcher(),
  get server() { throw new Error("not ready"); },
};
const first = { plugin };
plugin.first = first;
export default {
  vite: {
    plugins: [plugin, first],
    define: {
      max: Infinity, only: /^a/, day: new Date(0), page: new URL("http://x.y/"),
      key: Buffer.from("secret"), names: new Map([["a", 1]]),
      bare: Object.assign(Object.create(Object.create(null)), { b: 2 }), noName: new (class {})(),
    },
  },
};
`);

    const text = await runGwen(game, "info");
    const json = await runGwen(game, "info", "--json");

    const plugin = {
      name: "own",
      transform: "[function]",
      watcher: "[Watcher]",
      server: "[getter]",
      first: { plugin: "[circular]" },
    };
    const define = {
      max: "Infinity",
      only: "/^a/",
      day: "1970-01-01T00:00:00.000Z",
      page: "http://x.y/",
      key: "[Buffer]",
      names: "[Map]",
      noName: "[object]",
    };
    const plugins = [plugin, "[circular]"];
    expect(json).toMatchObject({ code: 0, error: "" });
    expect(JSON.parse(json.out)).toHaveProperty("config.vite", {
      plugins,
      define: { ...define, bare: { b: 2 } },
    });
    expect(text.out).toContain(`\n  vite.plugins: ${JSON.stringify(plugins)}\n`);
    for (const [name, value] of Object.entries(define)) {
      expect(text.out).toContain(`\n  vite.define.${name}: ${JSON.stringify(value)}\n`);
    }
  });

  it("keeps stdout for its output when a module writes there", async () => {
    game = await writeModuleGame(
      'import loud from "@me/loud/module";\nexport default { modules: [loud()] };\n',
      {
        "@me/loud": `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({
  meta: { name: "@me/loud" },
  setup() { console.log("from a log"); process.stdout.write("from a write\\n"); },
});
`,
      },
    );

    const { code, out, error } = await runGwen(game, "info", "--json");

    expect(code).toBe(0);
    expect(out).toMatch(/^\{\n/);
    expect(JSON.parse(out)).toHaveProperty("modules.0.name", "@me/loud");
    expect(error).toContain("from a log\nfrom a write\n");
  });

  it("--json gives the same content", async () => {
    game = await writeModuleGame(CONFIG, PACKAGES);

    const { code, out, error } = await runGwen(game, "info", "--json", "--verbose");

    expect(code).toBe(0);
    expect(error).toContain("Starting info command");
    const info: unknown = JSON.parse(out);
    const kit = { from: "module", module: "@me/platformer" };
    const physics = "modules.1.modules.physics2d";
    const modules = [
      {
        name: "@me/pad",
        options: { players: 2 },
        sources: [{ path: ["players"], from: "game", at: "modules.0.players" }],
      },
      {
        name: "@gwenjs/physics2d",
        broughtBy: "@me/platformer",
        options: expect.objectContaining({ gravity: { x: 0, y: 900 } }),
        sources: expect.arrayContaining([
          { path: ["gravity", "x"], ...kit, at: `${physics}.gravity.x` },
          { path: ["gravity", "y"], ...kit, at: `${physics}.gravity.y` },
        ]),
      },
      {
        name: "@me/weather",
        broughtBy: "@me/sky",
        options: { rain: { heavy: false }, winds: ["north", "south"] },
        sources: [
          { path: ["rain", "heavy"], from: "default" },
          {
            path: ["winds"],
            from: "module",
            module: "@me/sky",
            at: "modules.1.modules.sky.modules.weather.winds",
          },
        ],
      },
      { name: "@me/sky", broughtBy: "@me/platformer", options: {}, sources: [] },
      {
        name: "@me/platformer",
        options: { gravity: 900, lives: 3, layers: { a: { b: 2 }, "a.b": 1 } },
        sources: [
          { path: ["gravity"], from: "game", at: "modules.1.gravity" },
          { path: ["lives"], from: "default" },
          { path: ["layers", "a", "b"], from: "default" },
          { path: ["layers", "a.b"], from: "game", at: "modules.1.layers.a.b" },
        ],
      },
    ];
    const config = {
      engine: expect.objectContaining({ variant: "physics2d" }),
      vite: { base: "/play/" },
      logger: { minLevel: "warn" },
    };
    expect(info).toEqual({ configFile: `${game}/gwen.config.ts`, modules, config });
  });

  it("shows a module named game as a module, and a value with no known author", async () => {
    game = await writeModuleGame("export default {};\n", {
      "@me/low": define(
        'meta: { name: "@me/low" }, defaults: { a: 1, loop }',
        "const loop = {};\nloop.self = loop;\n",
      ),
    });
    await fs.mkdir(`${game}/src/modules`, { recursive: true });
    await fs.writeFile(
      `${game}/src/modules/game.ts`,
      define(
        'meta: { name: "game" }, modules: () => ({ low: low({ a: 2 }) })',
        'import low from "@me/low/module";\n',
      ),
    );

    const { code, out } = await runGwen(game, "info");

    expect(code).toBe(0);
    expect(out).toContain(" a: 2  (module game)\n");
    expect(out).toContain(' loop.self: "[circular]"  (unknown)\n');
  });

  it("says that a game with no module has none", async () => {
    game = await writeModuleGame("export default {};\n");

    const { out } = await runGwen(game, "info");

    expect(out).toContain("\nModules\nnone\n\nConfig\n");
  });

  it.each([
    { broken: "a syntax error", config: "export default {", says: "APP:CONFIG_LOAD_FAILED" },
    {
      broken: "an unknown slot",
      config: CONFIG.replace("gravity: 900", "modules: { sound: false }"),
      says: "modules.1.modules.sound",
    },
  ])("stops with 2 and the reason for $broken", async ({ config, says }) => {
    game = await writeModuleGame(config, PACKAGES);

    const { code, out, error } = await runGwen(game, "info", "--json");

    expect({ code, out }).toEqual({ code: 2, out: "" });
    expect(error).toContain(says);
  });
});
