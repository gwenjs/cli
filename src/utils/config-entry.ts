import type { ESTree } from "vite";

/**
 * The name that the author calls in the entry `index` of `modules`, `platformer` for
 * `platformer({ … })`. Undefined when the text does not say it, as with `...kits`.
 */
export async function entryName(configText: string, index: number): Promise<string | undefined> {
  const { parseSync } = await import("vite");
  const { body } = parseSync("config.ts", configText).program;
  const constants = body.flatMap((node) =>
    node.type === "VariableDeclaration" ? node.declarations : [],
  );
  /** `node` without its type, or the value of the constant that it names. */
  const valueOf = (node: ESTree.Node | null | undefined): ESTree.Node | null | undefined => {
    if (
      node?.type === "ParenthesizedExpression" ||
      node?.type === "TSSatisfiesExpression" ||
      node?.type === "TSAsExpression"
    ) {
      return valueOf(node.expression);
    }
    if (node?.type !== "Identifier") return node;
    const constant = constants.find(({ id }) => id.type === "Identifier" && id.name === node.name);
    return constant === undefined ? node : valueOf(constant.init);
  };

  const exported = valueOf(
    body.find((node) => node.type === "ExportDefaultDeclaration")?.declaration,
  );
  // `defineConfig({ … })`, or the object alone.
  const config = exported?.type === "CallExpression" ? valueOf(exported.arguments[0]) : exported;
  if (config?.type !== "ObjectExpression") return undefined;
  const modules = config.properties.find(
    (each) =>
      each.type === "Property" && each.key.type === "Identifier" && each.key.name === "modules",
  );
  const list = modules?.type === "Property" ? valueOf(modules.value) : undefined;
  if (list?.type !== "ArrayExpression") return undefined;
  const entries = list.elements.slice(0, index + 1);
  if (entries.some((each) => each?.type === "SpreadElement")) return undefined;
  const entry = valueOf(entries[index]);
  const name = entry?.type === "CallExpression" ? entry.callee : entry;
  return name?.type === "Identifier" ? name.name : undefined;
}
