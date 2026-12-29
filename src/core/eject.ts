/**
 * Copies one actor of a kit into the game. The kit says what can be copied, in `gwen.eject` of its
 * `package.json`: for each actor, the `file` to copy and the entry (`from`) that exports it today.
 * The file is copied as it is: the kit ships one that a game can own. So this command knows no kit.
 */

import { mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "pathe";

export class EjectError extends Error {}

export interface ImportChange {
  /** `src/scenes/Level.ts:4` */
  readonly at: string;
  readonly before: string;
  readonly after: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const codeOf = (error: unknown): unknown => (isRecord(error) ? error["code"] : undefined);

/** For a read that finds no file: `undefined`. */
const absent = (error: unknown): undefined => {
  if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(String(codeOf(error)))) throw error;
};

/** The folder of an installed package and its manifest: a workspace may install it above the game. */
async function findKit(root: string, kit: string): Promise<{ folder: string; manifest: unknown }> {
  if (/^(@[\w-][\w.-]*\/)?[\w-][\w.-]*$/.test(kit)) {
    for (let from = resolve(root); ; from = dirname(from)) {
      const folder = join(from, "node_modules", kit);
      const text = await readFile(join(folder, "package.json"), "utf8").catch(absent);
      try {
        if (text !== undefined) return { folder, manifest: JSON.parse(text) };
      } catch (cause) {
        throw new EjectError(`The package.json of ${kit} is not valid JSON.`, { cause });
      }
      if (dirname(from) === from) break;
    }
  }
  throw new EjectError(`${kit} is not installed in this game. Run "gwen add ${kit}" first.`);
}

function actorsOf(kit: string, manifest: unknown): ReadonlyMap<string, unknown> {
  const gwen = isRecord(manifest) ? manifest["gwen"] : undefined;
  const actors = isRecord(gwen) ? gwen["eject"] : undefined;
  if (!isRecord(actors) || Object.keys(actors).length === 0)
    throw new EjectError(`${kit} has no actor to copy.`);
  return new Map(Object.entries(actors).sort(([a], [b]) => a.localeCompare(b)));
}

/** The text of `file`, which must be in the folder of the kit once its links are followed. */
async function readOfKit(kit: string, folder: string, actor: string, file: string) {
  const inKit = await realpath(folder);
  const path = await realpath(resolve(inKit, file)).catch(absent);
  const inside = path && relative(inKit, path);
  if (inside?.startsWith("..") || (inside && isAbsolute(inside)))
    throw new EjectError(`Nothing was written: the file of ${actor} is outside ${kit}: ${file}`);
  const text = path && (await readFile(path, "utf8").catch(absent));
  if (text === undefined)
    throw new EjectError(`${kit} does not ship the file of ${actor}: ${file}`);
  return text;
}

/** `Hero as Player`, in an import or an export: `last` is its end. */
interface Taken {
  readonly importName: { kind: string; name: string | null; start: number | null };
  readonly isType: boolean;
  readonly last: number | null;
}

/** Where `src/` takes the actor by its name from the kit, each with what takes its place. */
async function findImports(root: string, actor: string, from: string): Promise<ImportChange[]> {
  const { parseSync } = await import("vite");
  const files = (await readdir(join(root, "src"), { recursive: true }).catch(absent)) ?? [];
  const changes: ImportChange[] = [];
  for (const file of files.filter((name) => /\.[cm]?[jt]sx?$/.test(name)).sort()) {
    const path = join("src", file);
    const code = (await readFile(join(root, path), "utf8").catch(absent))?.replaceAll("\r\n", "\n");
    if (!code?.includes(from)) continue;
    const { staticImports, staticExports } = parseSync(path, code).module;
    const lines = [
      ...staticImports.map(({ start, end, moduleRequest: spec, entries }) => {
        const names = entries.map((entry): Taken => ({ ...entry, last: entry.localName.end }));
        return { word: "import", start, end, spec, names };
      }),
      ...staticExports.map(({ start, end, entries }) => {
        const names = entries.map((entry): Taken => ({ ...entry, last: entry.exportName.end }));
        return { word: "export", start, end, spec: entries[0]?.moduleRequest, names };
      }),
    ];
    const copy = relative(dirname(path), `src/actors/${actor}`).replace(/^(?!\.)/, "./");
    for (const { word, start, end, spec, names } of lines) {
      const moved = names.filter(({ importName: { name } }) => name === actor);
      if (spec?.value !== from || moved.length === 0) continue;
      const before = code.slice(start, end);
      /** `import Kit, { Hero as Player, type HeroProps } from "…";` */
      const line = (kept: Taken[], target: string): string => {
        const types = kept.every(({ isType }) => isType) ? "type " : "";
        const texts = kept.map(({ importName, last, isType }) => {
          const text = `${isType && !types ? "type " : ""}${code.slice(importName.start ?? 0, last ?? 0)}`;
          return word === "import" && importName.kind === "Default" ? text : `{ ${text} }`;
        });
        const quote = code[spec.start];
        const list = texts.join(", ").replaceAll(" }, { ", ", ");
        return `${word} ${types}${list} from ${quote}${target}${quote}${before.endsWith(";") ? ";" : ""}`;
      };
      const others = names.filter((name) => !moved.includes(name));
      const at = `${path}:${code.slice(0, start).split("\n").length}`;
      const after = [...(others.length > 0 ? [line(others, from)] : []), line(moved, copy)];
      changes.push({ at, before, after });
    }
  }
  return changes;
}

/** Copies the file of `actor` to `src/actors/<actor>.ts`, never over another one. */
export async function eject(
  root: string,
  kit: string,
  actor: string | undefined,
): Promise<{ file: string; from: string; changes: ImportChange[] }> {
  const { folder, manifest } = await findKit(root, kit);
  const actors = actorsOf(kit, manifest);
  const list = [...actors.keys()].join(", ");
  if (actor === undefined) throw new EjectError(`Say which actor of ${kit} to copy: ${list}.`);
  const entry = actors.get(actor);
  if (entry === undefined)
    throw new EjectError(`${kit} has no actor ${actor} to copy. It has: ${list}.`);
  if (!/^[A-Za-z_$][\w$]*$/.test(actor))
    throw new EjectError(`Nothing was written: "${actor}" is not the name of an actor.`);
  const { file: source, from } = isRecord(entry) ? entry : {};
  if (typeof source !== "string" || typeof from !== "string")
    throw new EjectError(`${kit} must give "file" and "from" for ${actor} in gwen.eject.`);

  const text = await readOfKit(kit, folder, actor, source);
  const file = `src/actors/${actor}.ts`;
  // Before the copy: what fails here writes nothing.
  const changes = await findImports(root, actor, from);
  await mkdir(join(root, "src/actors"), { recursive: true });
  try {
    // `wx` fails when something is there, even a link: no other program can add the file in between.
    await writeFile(join(root, file), text, { flag: "wx" });
  } catch (error) {
    if (codeOf(error) !== "EEXIST") throw error;
    throw new EjectError(`${file} is already there. Nothing was written.`);
  }
  return { file, from, changes };
}
