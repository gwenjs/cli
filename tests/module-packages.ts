/** Small packages with a GWEN module, and the config of a game that lists them. */

export const PASSED = "✓ packages of the modules: ";

export const code = (name: string, body = "setup() {}") =>
  `import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({ meta: { name: "${name}" }, ${body} });`;

/** A module that brings each package of `brings`, and has it in its `peerDependencies`. */
export function pack(
  name: string,
  brings: Record<string, string> = {},
  more = {},
  version = "1.0.0",
) {
  const names = Object.keys(brings);
  const imports = names.map((each, index) => `import b${index} from "${each}/module";\n`);
  const slots = `modules: () => ({ ${names.map((_, index) => `s${index}: b${index}()`)} }), setup() {}`;
  const manifest = { type: "module", exports: { "./module": "./module.js" }, ...more };
  return {
    name,
    version,
    manifest: { peerDependencies: brings, ...manifest },
    files: { "module.js": imports.join("") + code(name, names.length > 0 ? slots : undefined) },
  };
}

export const PAD = pack("@me/pad");
export const PAD_2 = pack("@me/pad", {}, {}, "2.0.0");
export const KIT = pack("@me/kit", { "@me/pad": "^1.0.0" });

export const list = (...names: string[]) =>
  [
    ...names.map((name, index) => `import m${index} from "${name}/module";`),
    `export default { modules: [${names.map((_, index) => `m${index}()`).join(", ")}] };`,
  ].join("\n");
