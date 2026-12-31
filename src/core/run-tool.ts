/** Runs a tool that the project installs, as oxlint, and says why when it does not run. */

import fs from "node:fs";
import path from "node:path";
import { installCommand, isApart } from "../utils/package-manager.js";
import { execSafe } from "../utils/processes.js";
import { withRepair } from "../utils/repair.js";
import { listingsOf } from "./peer-packages.js";

export interface ToolResult {
  success: boolean;
  exitCode: number;
  /** What the tool printed. */
  output: string;
  /** Why the tool did not start, or was stopped. Absent when it ended by itself, with faults or not. */
  error?: string;
}

/** The one of the `node_modules` of the project or of a folder above, else the one of the `PATH`. */
export async function runTool(tool: string, args: string[]): Promise<ToolResult> {
  // Not the `preferLocal` of execa: it leaves a folder that is in the `PATH` already, as the one of
  // the game in `pnpm run`, behind the ones above it.
  const folders = [
    ...upFrom(process.cwd()).map((folder) => path.join(folder, "node_modules/.bin")),
    ...(process.env["PATH"]?.split(path.delimiter) ?? []),
  ];
  // Windows only.
  const extensions = ["", ...(process.env["PATHEXT"]?.split(";") ?? [])];
  const isThere = folders.some((folder) =>
    extensions.some((extension) => isFile(path.join(folder, tool + extension))),
  );
  if (!isThere) {
    return { success: false, exitCode: 1, output: "", error: await notInstalled(tool) };
  }
  // On Windows, `PATH` comes before a `Path` that is there too.
  const env = { PATH: folders.join(path.delimiter) };
  const { stdout, stderr, failure, ...ended } = await execSafe(tool, args, { env });
  if (failure === undefined) return { ...ended, output: stdout || stderr };
  return { ...ended, output: [stdout, stderr].filter(Boolean).join("\n"), error: failure };
}

const isFile = (file: string) => fs.existsSync(file) && fs.statSync(file).isFile();

/** The folder, then each one above it. */
function upFrom(folder: string): string[] {
  const above = path.dirname(folder);
  return above === folder ? [folder] : [folder, ...upFrom(above)];
}

async function notInstalled(tool: string): Promise<string> {
  const from = process.cwd();
  // The command can run in a folder of the project.
  const cwd = upFrom(from).find((folder) => isFile(path.join(folder, "package.json"))) ?? from;
  // An install in a game apart does not read what a folder above lists.
  const isAlone = await isApart(cwd);
  const isListed = (await listingsOf(tool, cwd)).some(
    ({ isOwn, fields }) =>
      (isOwn || !isAlone) && fields.some((field) => field !== "peerDependencies"),
  );
  // A plain install keeps the version that the project asks for.
  const install = await installCommand(isListed ? [] : [tool], { cwd, dev: true });
  // Not the `from` of `installCommand`: with `--prefix`, npm does not see the workspace of a game.
  const enter = cwd === from ? [] : [`cd "${cwd}"`];
  return withRepair([`${tool} is not installed`], [...enter, install]);
}
