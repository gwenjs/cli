// @vitest-environment happy-dom
/** `gwen init` reads the range too, and the tests of its game run in a DOM: Vite rewrites `new URL()` there. */

import { expect, it } from "vitest";

it("the range of the cli is read in a DOM too", async () => {
  await expect(import("../../src/utils/node-version.js")).resolves.toHaveProperty(
    "NODE_RANGE",
    "^22.18.0 || >=24.3.0",
  );
});
