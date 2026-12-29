/**
 * The `contract requirements satisfied` check of `gwen doctor`: the real command, in a game with
 * packages of modules, and a registry that says what each one requires and provides.
 */

import fs from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeModuleGame } from "../module-game.js";
import { entry, releaseRegistry, useRegistry } from "../registry-fixture.js";
import { runGwen } from "../run-gwen.js";

const CHECK = "contract requirements satisfied";
const PASSED = `✓ ${CHECK}: `;
const FAILED = `✗ ${CHECK}: `;
const MISSING = '@fixture/consumer requires service "fixture:svc" (provided by @fixture/provider)';

const define = (name: string, body = "setup() {}", imports = "") =>
  `import { defineGwenModule } from "@gwenjs/kit/module";\n${imports}export default defineGwenModule({ meta: { name: "${name}" }, ${body} });\n`;
const kit = (name: string, brings: string) =>
  define(
    name,
    "modules: () => ({ brought: brought() }), setup() {}",
    `import brought from "@fixture/${brings}/module";\n`,
  );

const PACKAGES = {
  "@fixture/consumer": define("@fixture/consumer"),
  "@fixture/strict": define(
    "@fixture/strict",
    'setup(_, kit) { kit.addPlugin({ src: "@fixture/strict", name: "strict", requires: { services: ["fixture:svc"] } }); }',
  ),
  "@fixture/provider": define("@fixture/provider"),
  "@fixture/other": define("@fixture/other"),
  "@fixture/late": define("@fixture/late", 'setup() { throw new Error("no key"); }'),
  "@fixture/watcher": define("@fixture/watcher", "setup() { setInterval(() => {}, 1000); }"),
  "@me/plugin-kit": define(
    "@me/plugin-kit",
    'setup(_, kit) { kit.addPlugin({ src: "@me/plugin", name: "me:svc", provides: ["fixture:svc"] }); }',
  ),
  "@me/provider-kit": kit("@me/provider-kit", "provider"),
  "@me/consumer-kit": kit("@me/consumer-kit", "consumer"),
};

/** The text of a config that lists the modules of these packages. */
const list = (...packages: string[]) =>
  [
    ...packages.map((name, index) => `import m${index} from "${name}/module";`),
    `export default { modules: [${packages.map((_, index) => `m${index}()`).join(", ")}] };`,
  ].join("\n");

let registry: string;
let game: string;

beforeEach(async () => {
  registry = await useRegistry({
    modules: [
      entry("consumer", { requires: { services: ["fixture:svc", "layerManager"] } }),
      entry("strict", { requires: { services: ["fixture:svc"] } }),
      entry("provider", { provides: ["fixture:svc"] }),
      entry("other"),
    ],
  });
});

afterEach(async () => {
  await releaseRegistry(registry);
  await fs.rm(game, { recursive: true, force: true });
});

/** Runs `gwen doctor` in a game with this config, or with none. */
async function doctor(config?: string) {
  game = await writeModuleGame(config ?? "", PACKAGES);
  if (config === undefined) await fs.rm(`${game}/gwen.config.ts`);
  const { code, out, error } = await runGwen(game, "doctor");
  return { code, said: out + error };
}

describe("gwen doctor", { timeout: 60_000 }, () => {
  it("reports nothing for a plugin that a kit brings", async () => {
    const { code, said } = await doctor(list("@fixture/consumer", "@me/provider-kit"));

    expect(said).toContain(`${PASSED}3 module(s) checked`);
    expect(code).toBe(0);
  });

  it("reports nothing for a plugin that a kit adds in its setup", async () => {
    const { code, said } = await doctor(list("@fixture/consumer", "@me/plugin-kit"));

    expect(said).toContain(`${PASSED}2 module(s) checked`);
    expect(code).toBe(0);
  });

  it("reports what a module brought by a kit still needs", async () => {
    const { code, said } = await doctor(list("@me/consumer-kit"));

    expect(said).toContain(FAILED + MISSING);
    expect(said).not.toContain("layerManager");
    expect(code).toBe(1);
  });

  it("names the package to add when the plugin of the module declares its need too", async () => {
    const { code, said } = await doctor(list("@fixture/strict"));

    expect(said).toContain(MISSING.replace("consumer", "strict"));
    expect(said).toContain("APP:SERVICE_PROVIDER_MISSING");
    expect(code).toBe(1);
  });

  it("passes when the game lists the provider", async () => {
    const { code, said } = await doctor(list("@fixture/provider", "@fixture/consumer"));

    expect(said).toContain(`${PASSED}2 module(s) checked`);
    expect(code).toBe(0);
  });

  it("ignores a module of the registry that is not in the game", async () => {
    const { said } = await doctor(list("@fixture/other"));

    expect(said).toContain(`${PASSED}1 module(s) checked`);
  });

  it("has nothing to check in a game with no module", async () => {
    const { code, said } = await doctor("export default {};");

    expect(said).toContain(`${PASSED}the game has no module to check`);
    expect(code).toBe(0);
  });

  it.each([
    { state: "does not load", config: "export default {" },
    { state: "is absent", config: undefined },
  ])("still gives the other checks when the config $state", async ({ config }) => {
    const { code, said } = await doctor(config);

    expect(said).toContain("✗ gwen.config.ts parses: ");
    expect(said).toContain("✓ WASM binary: ");
    expect(said).toContain(`${FAILED}not checked, gwen.config.ts is absent or does not load`);
    expect(code).toBe(1);
  });

  it("ends when a module leaves a timer", async () => {
    const { code, said } = await doctor(list("@fixture/watcher"));

    expect(said).toContain("All checks passed ✓");
    expect(code).toBe(0);
  });

  it("gives the reason when the modules do not install", async () => {
    const config = list("@me/provider-kit").replace("m0()", "m0({ modules: { sound: false } })");
    const { code, said } = await doctor(config);

    expect(said).toContain(FAILED);
    expect(said).toContain("modules.0.modules.sound");
    expect(code).toBe(1);
  });

  it("gives the reason, and no false report, when a setup throws before the kit", async () => {
    const config = list("@fixture/late", "@fixture/consumer", "@me/plugin-kit");
    const { code, said } = await doctor(config);

    expect(said).toContain(FAILED);
    expect(said).toContain("no key");
    expect(said).not.toContain(MISSING);
    expect(code).toBe(1);
  });
});
