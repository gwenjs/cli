/**
 * A module reaches `gwen.config.ts` as an imported value: `import audio from '@gwenjs/audio/module'`,
 * then `modules: [audio()]`. These helpers name that import.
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
