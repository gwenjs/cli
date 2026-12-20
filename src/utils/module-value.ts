/**
 * A module reaches `gwen.config.ts` as an imported value: `import audio from '@gwenjs/audio/module'`,
 * then `modules: [audio()]`. These helpers name that import and read the `modules` array as text.
 */

const RESERVED = new Set(
  "arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield".split(
    " ",
  ),
);

/** The path a module is imported from: the `./module` export of its package. */
export function moduleImportPath(npm: string): string {
  return `${npm}/module`;
}

/**
 * The name of the import of a module: the last segment of its package name in camelCase
 * (`@gwenjs/renderer-html` → `rendererHtml`). A reserved word or a name in `taken` gets the
 * `Module` suffix, then a number.
 *
 * @param npm - The package name of the module.
 * @param taken - Names already bound in the file.
 */
export function moduleBindingName(npm: string, taken: ReadonlySet<string> = new Set()): string {
  const segment = npm.slice(npm.lastIndexOf("/") + 1);
  const camel = segment
    .replace(/[^A-Za-z0-9_$]+(.)?/g, (_, next: string | undefined) => (next ?? "").toUpperCase())
    .replace(/^[A-Z]/, (first) => first.toLowerCase());
  const base = camel === "" ? "gwenModule" : /^[0-9]/.test(camel) ? `_${camel}` : camel;
  if (!RESERVED.has(base) && !taken.has(base)) return base;
  let name = `${base}Module`;
  for (let index = 2; taken.has(name); index += 1) name = `${base}Module${index}`;
  return name;
}

/** Index just past the string literal or comment that starts at `index`, or `index` itself. */
function skipLiteral(text: string, index: number): number {
  const char = text[index];
  if (char === "/" && text[index + 1] === "/") {
    const end = text.indexOf("\n", index);
    return end === -1 ? text.length : end;
  }
  if (char === "/" && text[index + 1] === "*") {
    const end = text.indexOf("*/", index + 2);
    return end === -1 ? text.length : end + 2;
  }
  if (char !== "'" && char !== '"' && char !== "`") return index;
  let cursor = index + 1;
  while (cursor < text.length && text[cursor] !== char) {
    cursor += text[cursor] === "\\" ? 2 : 1;
  }
  return cursor + 1;
}

/**
 * Walks `text` from `start`, skipping literals and comments, and calls `visit` with each other
 * character and the bracket depth before it. Stops when `visit` returns true.
 */
function walk(text: string, start: number, visit: (index: number, depth: number) => boolean): void {
  let depth = 0;
  let index = start;
  while (index < text.length) {
    const next = skipLiteral(text, index);
    if (next !== index) {
      index = next;
      continue;
    }
    if (visit(index, depth)) return;
    const char = text[index];
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    index += 1;
  }
}

/** The `[` and its matching `]` of the `modules` array, or undefined when the file has none. */
export function findModulesArray(content: string): { open: number; close: number } | undefined {
  const match = /modules\s*:\s*\[/.exec(content);
  if (!match) return undefined;
  const open = match.index + match[0].length - 1;
  let close = -1;
  walk(content, open + 1, (index, depth) => {
    if (depth === 0 && content[index] === "]") {
      close = index;
      return true;
    }
    return false;
  });
  return close === -1 ? undefined : { open, close };
}

/** The top-level entries of an array body, trimmed, in order. */
export function splitEntries(body: string): string[] {
  const entries: string[] = [];
  let from = 0;
  walk(body, 0, (index, depth) => {
    if (depth === 0 && body[index] === ",") {
      entries.push(body.slice(from, index).trim());
      from = index + 1;
    }
    return false;
  });
  entries.push(body.slice(from).trim());
  return entries.filter((entry) => entry !== "");
}

/** The names bound in the file, read from its identifiers outside literals and comments. */
export function boundNames(content: string): Set<string> {
  let code = "";
  walk(content, 0, (index) => {
    code += content[index];
    return false;
  });
  return new Set(code.match(/[A-Za-z_$][\w$]*/g) ?? []);
}

/** The default imports of a `./module` export: binding name → package name. */
export function moduleImports(content: string): Map<string, string> {
  const imports = new Map<string, string>();
  for (const match of content.matchAll(
    /^import\s+([A-Za-z_$][\w$]*)\s+from\s*(['"])([^'"\n]+)\/module\2/gm,
  )) {
    const [, binding, , npm] = match;
    if (binding !== undefined && npm !== undefined) imports.set(binding, npm);
  }
  return imports;
}
