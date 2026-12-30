import type { ESTree } from "vite";

type Node = ESTree.Node | null | undefined;

export type ConfigText = Awaited<ReturnType<typeof parseConfig>>;

/**
 * What the text of a config says, read by the parser: a comment or a string is not code.
 *
 * `list` is the `modules` list of the exported config. When the text does not say if it has one, as
 * in `export default wrap(config)`, it is the only one of the file, and `isExact` is false. It is false
 * too for `[ … ].filter(Boolean)`: the game can have another list than the text.
 */
export async function parseConfig(configText: string) {
  const { parseSync, Visitor } = await import("vite");
  const { program } = parseSync("config.ts", configText);
  const { body } = program;
  const constants = body.flatMap((node) => {
    const declared = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    return declared?.type === "VariableDeclaration" ? declared.declarations : [];
  });
  const imported = body.filter((node) => node.type === "ImportDeclaration");
  /** `node` without its type, or the value of the constant that it names. */
  const valueOf = (node: Node, seen: readonly string[] = []): Node => {
    if (
      node?.type === "TSNonNullExpression" ||
      node?.type === "ParenthesizedExpression" ||
      node?.type === "TSSatisfiesExpression" ||
      node?.type === "TSAsExpression"
    ) {
      return valueOf(node.expression, seen);
    }
    if (node?.type !== "Identifier" || seen.includes(node.name)) return node;
    const constant = constants.find(({ id }) => id.type === "Identifier" && id.name === node.name);
    return constant === undefined ? node : valueOf(constant.init, [...seen, node.name]);
  };

  const exported = valueOf(
    body.find((node) => node.type === "ExportDefaultDeclaration")?.declaration,
  );
  const defined =
    exported?.type === "CallExpression" &&
    exported.callee.type === "Identifier" &&
    exported.callee.name === "defineConfig";
  const config = defined ? valueOf(exported.arguments[0]) : exported;
  /** The `[ … ]` of `modules: [ … ]`, also when methods get it. */
  const listOf = (node: Node): ESTree.ArrayExpression | undefined => {
    const value = valueOf(node);
    if (value?.type === "ArrayExpression") return value;
    const method = value?.type === "CallExpression" ? value.callee : undefined;
    return method?.type === "MemberExpression" ? listOf(method.object) : undefined;
  };
  const isModules = (node: Node): node is ESTree.ObjectProperty =>
    node?.type === "Property" && node.key.type === "Identifier" && node.key.name === "modules";
  const names: string[] = [];
  const uses = new Set<string>();
  const found: ESTree.ObjectProperty[] = [];
  new Visitor({
    Identifier({ name, start }) {
      names.push(name);
      if (!imported.some((each) => each.start <= start && start < each.end)) uses.add(name);
    },
    Property(node) {
      if (isModules(node) && listOf(node.value)) found.push(node);
    },
  }).visit(program);
  const own = config?.type === "ObjectExpression" ? config.properties.find(isModules) : undefined;
  // A whole config with no list has none: another tool can have this one.
  const isWhole =
    config?.type === "ObjectExpression" &&
    config.properties.every(({ type }) => type === "Property");
  const only = found.length === 1 && !isWhole ? found[0] : undefined;
  const list = listOf((own ?? only)?.value);
  const imports = imported.flatMap(({ importKind, source, specifiers }) =>
    specifiers.flatMap((each) => {
      const isType = importKind === "type" || ("importKind" in each && each.importKind === "type");
      const { name } = each.local;
      const isDefault = each.type === "ImportDefaultSpecifier";
      return isType ? [] : { name, from: source.value, isDefault, isUsed: uses.has(name) };
    }),
  );
  const entries = (list?.elements ?? []).map((element) => {
    const entry = valueOf(element);
    const called = entry?.type === "CallExpression" ? entry.callee : entry;
    const name = called?.type === "Identifier" ? called.name : undefined;
    const text = entry?.type === "Literal" && typeof entry.value === "string" ? entry.value : "";
    // A function of the config itself is not the kit.
    return { type: entry?.type, text, own: imports.find((each) => each.name === name) };
  });
  return {
    names,
    imports,
    lastImport: imported.filter(({ end }) => end <= (list?.start ?? end)).at(-1),
    list: list && { open: list.start, close: list.end - 1 },
    isExact: own !== undefined && valueOf(own.value) === list,
    entries,
  };
}

/**
 * The name that the author calls in the entry `index` of `modules`, `platformer` for
 * `platformer({ … })`. Undefined when the text does not say it, as with `...kits`.
 *
 * @param isCall - The entry is the result of a call. When the text has no call, another file has it.
 */
export async function entryName(
  configText: string,
  index: number,
  isCall: boolean,
): Promise<string | undefined> {
  const { entries, isExact } = await parseConfig(configText);
  if (!isExact) return undefined;
  if (entries.slice(0, index + 1).some(({ type }) => type === "SpreadElement")) return undefined;
  if (isCall && entries[index]?.type !== "CallExpression") return undefined;
  return entries[index]?.own?.name;
}
