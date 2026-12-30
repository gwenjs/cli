/** The kits with optional slots of the tests of `gwen add`, and the packages that they bring. */

import type { FixturePackage } from "./npm-registry.js";

export const KIT = "@me/platformer";

/** The code of a module. `needs` are slots that it always brings, `can` its optional slots. */
function code(name: string, needs: Record<string, string>, can: Record<string, string>): string {
  const imports = Object.values(needs).map(
    (from, index) => `import need${index} from "${from}/module";`,
  );
  const slots = [
    ...Object.keys(needs).map((slot, index) => `"${slot}": need${index}()`),
    ...Object.entries(can).map(
      ([slot, from]) =>
        `"${slot}": optionalModule(async () => (await import("${from}/module")).default(), { package: "${from}" })`,
    ),
  ];
  return [
    'import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";',
    ...imports,
    `export default defineGwenModule({ meta: { name: "${name}" }, modules: () => ({ ${slots.join(", ")} }), setup() {} });\n`,
  ].join("\n");
}

function fixture(
  name: string,
  {
    version = "1.0.0",
    range = "^1.0.0",
    needs = {},
    can = {},
  }: Partial<Record<"needs" | "can", Record<string, string>>> & {
    version?: string;
    range?: string;
  } = {},
): FixturePackage {
  const optional = Object.values(can);
  const peers = [...Object.values(needs), ...optional];
  const manifest = {
    type: "module",
    exports: { "./module": "./module.js" },
    peerDependencies: Object.fromEntries(peers.map((peer) => [peer, range])),
    peerDependenciesMeta: Object.fromEntries(optional.map((peer) => [peer, { optional: true }])),
  };
  return { name, version, manifest, files: { "module.js": code(name, needs, can) } };
}

/** Brings the platformer always, and turns its camera off. */
const calm = fixture("@me/calm", { needs: { "my-kit": KIT } });
calm.files["module.js"] = code("@me/calm", { "my-kit": KIT }, {}).replace(
  "need0()",
  "need0({ modules: { camera: false } })",
);

/** Brings the world always, and turns off the slot that holds the platformer. */
const hush = fixture("@me/hush", { needs: { world: "@me/world" } });
hush.files["module.js"] = code("@me/hush", { world: "@me/world" }, {}).replace(
  "need0()",
  'need0({ modules: { "my-kit": false } })',
);

export const optionalPackages: FixturePackage[] = [
  calm,
  hush,
  fixture("@me/base"),
  fixture("@me/pad"),
  fixture("@me/camera"),
  fixture("@me/camera", { version: "2.0.0" }),
  fixture("@me/sound"),
  fixture(KIT, { needs: { pad: "@me/pad" }, can: { camera: "@me/camera", sound: "@me/sound" } }),
  fixture("@me/world", { can: { "my-kit": KIT } }),
  // Two ways to the platformer: in a slot, and in a kit that another slot brings.
  fixture("@me/diamond", { can: { a: KIT, b: "@me/diver" } }),
  fixture("@me/diver", { needs: { kit: KIT } }),
  // Two slots that need one kit, and a slot whose kit turns off a slot of the other.
  fixture("@me/two", { can: { a: "@me/left", b: "@me/right" } }),
  fixture("@me/left", { needs: { kit: KIT } }),
  fixture("@me/right", { needs: { kit: KIT } }),
  fixture("@me/mixed", { can: { a: KIT, b: "@me/calm" } }),
  fixture("@me/far", { can: { a: "@me/world", b: "@me/hush" } }),
  fixture("@me/odd", { can: { "x.modules.y": "@me/camera" } }),
  // The same name of slot as in the kit that it can bring.
  fixture("@me/pair", { can: { camera: "@me/pad", kit: KIT } }),
  fixture("@me/dots", { can: { a: "@me/camera", "a.b": "@me/sound" } }),
  // Its slot needs a package that a game can have in another version.
  fixture("@me/zoom", { can: { lens: "@me/lens", sound: "@me/sound" } }),
  fixture("@me/lens", { needs: { camera: "@me/camera" } }),
  // Its slot brings the kit again.
  fixture("@me/ring", { can: { back: "@me/back" } }),
  fixture("@me/back", { needs: { ring: "@me/ring" } }),
  fixture("@me/film", { can: { camera: "@me/camera" }, range: "^2.0.0" }),
  fixture("@me/broken", { can: { gone: "@me/gone" } }),
];
