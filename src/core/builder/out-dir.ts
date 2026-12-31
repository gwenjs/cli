/** Where a build writes: it empties a folder only when no file of the author can be in it. */

import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { BuildEnvironmentOptions, Plugin, ResolvedConfig } from "vite";
import { logger } from "../../utils/logger.js";
import { parseError } from "../types/guards.js";
import type { BuildContext } from "./context.js";
import { generateManifest, MANIFEST } from "./manifest.js";

/** The page that GWEN makes, as Vite names it in a build. */
const MADE_PAGE = ".gwen/index.html";

/** The true address of a folder, links followed. One that does not exist yet is in a folder that does. */
function realFolder(folder: string): string {
  // `native` also gives the true case: on macOS, `SRC` is `src`.
  if (existsSync(folder)) return realpathSync.native(folder);
  const parent = path.dirname(path.resolve(folder));
  return parent === folder ? folder : path.join(realFolder(parent), path.basename(folder));
}

/** Whether `folder` is `parent`, or is in it. */
function isIn(parent: string, folder: string): boolean {
  const [first] = path.relative(realFolder(parent), realFolder(folder)).split(path.sep);
  return first !== ".." && !path.isAbsolute(first ?? "");
}

const isSame = (one: string, other: string) => realFolder(one) === realFolder(other);

/** The `dir` of each output that the config of the game sets. */
function ownDirs(build: BuildEnvironmentOptions): string[] {
  const output = (build.rolldownOptions ?? build.rollupOptions)?.output ?? [];
  return (Array.isArray(output) ? output : [output]).flatMap(({ dir }) => dir ?? []);
}

/** The folders that Vite empties, then writes in. */
function foldersOf(root: string, build: BuildEnvironmentOptions): string[] {
  const own = ownDirs(build);
  const dirs = own.length === 0 ? [build.outDir ?? "dist"] : own;
  return [...new Set(dirs.map((dir) => path.resolve(root, dir)))];
}

/** Why a build cannot write in `folder`, or `undefined`. */
function whyNot(game: string, publicDir: string, folder: string): string | undefined {
  if (isIn(folder, game)) return isIn(game, folder) ? "it is the game" : "the game is in it";
  for (const own of [path.join(game, "src"), path.join(game, "node_modules"), publicDir]) {
    if (own && isIn(folder, own)) return `it has the files of ${path.basename(own)}`;
  }
  if (!existsSync(folder)) return undefined;
  if (!statSync(folder).isDirectory()) return "it is a file";
  const isDist = realFolder(folder) === path.join(realFolder(game), "dist");
  if (isDist || !isIn(game, folder)) return undefined;
  // Finder writes `.DS_Store` by itself.
  const files = readdirSync(folder).filter((file) => file !== ".DS_Store");
  return files.length === 0 || files.includes(MANIFEST)
    ? undefined
    : "it has files, and no build wrote them";
}

/** Stops the build before a file is written in `folder`, or deleted. `isAskable`: `--out-dir` can replace it. */
function check(ctx: BuildContext, publicDir: string, folder: string, isAskable: boolean): void {
  const why = whyNot(ctx.projectDir, publicDir, folder);
  if (why === undefined) return;
  const dist = path.join(ctx.projectDir, "dist");
  const advice = !isAskable
    ? "Change it in the `vite` field of gwen.config.ts, or in its plugins."
    : whyNot(ctx.projectDir, publicDir, dist) === undefined
      ? "Run `gwen build --out-dir dist`."
      : "Name a folder that does not exist yet with `--out-dir`.";
  throw new Error(
    `The build cannot write in ${folder}: ${why}. Nothing was deleted in it. ${advice}`,
  );
}

/** Stops the build when `--out-dir` asks for a folder and the build writes in another one. */
function checkAsked(ctx: BuildContext, folders: string[]): void {
  if (ctx.isOutDirAsked && !folders.every((folder) => isSame(folder, ctx.outDir))) {
    throw new Error(
      `--out-dir asks for ${ctx.outDir}, and the build writes in ${folders.join(", ")}: an output, an ` +
        "environment or a plugin names it in the `vite` field of gwen.config.ts. Take it out.",
    );
  }
}

/** Checks each folder that Vite will empty and write in. */
function checkAll(ctx: BuildContext, config: ResolvedConfig, isAskable: boolean): void {
  const { root, publicDir, build } = config;
  const folders = foldersOf(root, build);
  checkAsked(ctx, folders);
  for (const folder of folders) {
    check(ctx, publicDir, folder, isAskable);
    if (build.emptyOutDir && !isIn(ctx.projectDir, folder)) {
      throw new Error(
        `The build never empties ${folder}: it is out of the game. An environment or a plugin asks for it in the \`vite\` field of gwen.config.ts.`,
      );
    }
  }
}

/**
 * Checks the folders of the build before Vite writes. It looks again until the last moment, as a
 * plugin of the game can change them after the config is read.
 */
export function guardOutDir(ctx: BuildContext): Plugin {
  const isInGame = (folder: string) => isIn(ctx.projectDir, folder);
  let asked = "";
  return {
    name: "gwen-cli:out-dir",
    enforce: "post",
    config: {
      order: "post",
      handler: ({ root = ctx.projectDir, build = {} }) => {
        asked = path.resolve(root, build.outDir ?? "dist");
        const isEmptied = foldersOf(root, build).every(isInGame) && build.emptyOutDir !== false;
        return { build: { emptyOutDir: isEmptied } };
      },
    },
    async configResolved(config) {
      const build = config.environments.client?.build ?? config.build;
      const [folder = asked, ...others] = foldersOf(config.root, build);
      const isAskable = ownDirs(build).length + others.length === 0 && isSame(folder, asked);
      checkAll(ctx, { ...config, build }, isAskable);
      // `virtual:gwen-manifest` reads it there (#54), but a build that goes elsewhere can do without.
      const outDir = path.join(ctx.projectDir, "dist");
      if (whyNot(ctx.projectDir, config.publicDir, outDir) === undefined) {
        await generateManifest({ ...ctx, outDir }).catch((error: unknown) => {
          logger.warn(`No ${MANIFEST} in ${outDir}: ${parseError(error)}`);
        });
      }
    },
    buildStart() {
      const { root, build } = this.environment.config;
      for (const folder of foldersOf(root, build)) {
        if (!isInGame(folder)) logger.info(`${folder} is out of the game: its old files stay.`);
      }
    },
    buildEnd: {
      order: "post",
      handler(error) {
        if (error === undefined) checkAll(ctx, this.environment.config, false);
      },
    },
    renderStart: {
      order: "pre",
      async handler({ dir }) {
        const { root, publicDir, build } = this.environment.config;
        if (!build.write) return;
        const mark = async (outDir: string) => {
          if (isInGame(outDir)) await generateManifest({ ...ctx, outDir });
        };
        // Vite has just emptied the folders: a build that stops now can still be run again.
        const folders = foldersOf(root, build);
        for (const folder of folders) await mark(folder);
        // Rolldown writes here: `outputOptions` of a plugin can name another folder.
        const written = path.resolve(dir ?? root);
        if (folders.some((folder) => isSame(folder, written))) return;
        checkAsked(ctx, [written]);
        check(ctx, publicDir, written, false);
        await mark(written);
      },
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const page = bundle[MADE_PAGE];
        if (page?.type !== "asset") return;
        delete bundle[MADE_PAGE];
        this.emitFile({ type: "asset", fileName: "index.html", source: page.source });
      },
    },
  };
}
