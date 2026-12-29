import { Node, Project } from "ts-morph";

/**
 * The name that the author calls in the entry `index` of `modules`, `platformer` for
 * `platformer({ … })`. Undefined when the entry is not in the text of the config, as with `...kits`.
 */
export function entryName(configText: string, index: number): string | undefined {
  const file = new Project({ useInMemoryFileSystem: true }).createSourceFile("c.ts", configText);
  const exported = file.getExportAssignment((each) => !each.isExportEquals())?.getExpression();
  // `defineConfig({ … })`, or the object alone.
  const config = Node.isCallExpression(exported) ? exported.getArguments()[0] : exported;
  if (!Node.isObjectLiteralExpression(config)) return undefined;
  const modules = config.getProperty("modules");
  const list = Node.isPropertyAssignment(modules) ? modules.getInitializer() : undefined;
  if (!Node.isArrayLiteralExpression(list)) return undefined;
  const entries = list.getElements().slice(0, index + 1);
  const entry = entries[index];
  if (entries.some(Node.isSpreadElement) || !Node.isCallExpression(entry)) return undefined;
  return entry.getExpression().getText();
}
