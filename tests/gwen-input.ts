/**
 * What the tests use of `@gwenjs/input`, where it is not installed: see `paths` in
 * `tsconfig.test.json`. The CI installs it (see `generated-game.ts`), and reads its real types.
 */
import type { GwenPlugin } from "@gwenjs/core";

export declare function InputPlugin(): GwenPlugin;
