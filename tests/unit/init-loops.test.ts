/**
 * Update-phase callbacks of the generated systems walk their queries by chunk.
 *
 * `each()` and `useComponentFor` are per-entity paths: core warns when an update phase takes them
 * (`CORE:QUERY_PER_ENTITY_PATH`). `addComponent` there rewrites a whole component per entity instead
 * of writing the column in place. The rule reads direct callbacks only: a helper called from one is
 * not followed. The runtime test of `tests/integration/init-game.test.ts` covers that case.
 */

import { Node, Project, SyntaxKind } from "ts-morph";
import { describe, expect, it } from "vitest";
import { systemsTemplate } from "../../src/commands/init/templates/game/systems.js";

const UPDATE_PHASES = new Set(["onBeforeUpdate", "onUpdate", "onAfterUpdate"]);

/** `file:line name` for every call of one of `banned` inside an update-phase callback of `source`. */
function violations(file: string, source: string, banned: string[]): string[] {
  const sourceFile = new Project({ useInMemoryFileSystem: true }).createSourceFile(file, source);
  const found: string[] = [];
  for (const phase of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!UPDATE_PHASES.has(phase.getExpression().getText())) continue;
    for (const call of phase.getArguments()[0]?.getDescendantsOfKind(SyntaxKind.CallExpression) ??
      []) {
      const callee = call.getExpression();
      const name = Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText();
      if (banned.includes(name)) found.push(`${file}:${call.getStartLineNumber()} ${name}`);
    }
  }
  return found;
}

function generated(): [string, string][] {
  return Object.entries(systemsTemplate({ input: true })).map(([file, src]) => [file, src ?? ""]);
}

describe("generated update-phase callbacks", () => {
  it("no generated update-phase callback calls each() or useComponentFor", () => {
    const found = generated().flatMap(([file, src]) =>
      violations(file, src, ["each", "useComponentFor"]),
    );
    expect(found).toEqual([]);
  });

  it("no generated update-phase callback calls addComponent", () => {
    const found = generated().flatMap(([file, src]) => violations(file, src, ["addComponent"]));
    expect(found).toEqual([]);
  });

  it("the rule names the file and line of a call in an update phase", () => {
    const src = [
      "defineSystem(function S() {",
      "  onRender(() => { q.each() })",
      "  onUpdate((dt) => {",
      "    for (const e of q.each()) {}",
      "  })",
      "})",
    ].join("\n");
    expect(violations("Bad.ts", src, ["each"])).toEqual(["Bad.ts:4 each"]);
  });
});
