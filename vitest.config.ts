import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/isolate-games.ts", "tests/compiled-cli.ts"],
    typecheck: {
      tsconfig: "./tsconfig.test.json",
    },
  },
});
