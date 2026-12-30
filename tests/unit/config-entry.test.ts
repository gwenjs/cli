/** The name that a config calls in an entry of `modules`. A wrong name would be written by the author. */

import { describe, expect, it } from "vitest";
import { entryName } from "../../src/utils/config-entry.js";

const IMPORTS =
  'import { defineConfig } from "@gwenjs/app";\nimport a from "@me/a/module";\nimport b from "@me/b/module";\n';
const nameOfSecond = (code: string) => entryName(`${IMPORTS}${code}\n`, 1, true);

describe("entryName", () => {
  it.each([
    ["the config itself", "export default { modules: [a(), b()] };"],
    ["defineConfig", "export default defineConfig({ modules: [a(), b()] });"],
    ["a config with a type", "export default { modules: [a(), b()] as const } satisfies Config;"],
    ["constants", "const own = b();\nconst modules = [a(), own];\nexport default { modules };"],
  ])("gives the name of the call in %s", async (_, code) => {
    expect(await nameOfSecond(code)).toBe("b");
  });

  it.each([
    ["another function gets the config", "export default wrap({ modules: [a(), b()] });"],
    ["a method gets the list", "export default { modules: [a(), b()].reverse() };"],
    ["an entry before is spread", "export default { modules: [...more, b()] };"],
    ["the entry is not a call", "export default { modules: [a(), b] };"],
    [
      "the config has the function",
      "const c = () => b();\nexport default { modules: [a(), c()] };",
    ],
  ])("gives no name when %s", async (_, code) => {
    expect(await nameOfSecond(code)).toBeUndefined();
  });
});
