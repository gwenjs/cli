/**
 * The code of the process is 0 only when the command reached its end. Node ends a process that has
 * nothing left to do, with the code 0, even when the command still waits for a promise.
 */

import { ExitCode } from "./constants.js";

/** The code of a command that Ctrl+C ends: 128 and the number of the signal. */
export const INTERRUPTED = 130;

let reached = false;

/** The command did all that it had to do. */
export function reachEnd(): void {
  reached = true;
}

/** Ends the process of a command that did all that it had to do, with what a module left running. */
export function endCommand(): never {
  reachEnd();
  process.exit(ExitCode.SUCCESS);
}

/** Ends the process when a signal asks for it: 0 for a server that runs, else the code of the signal. */
export function endBySignal(code: number): never {
  process.exit(reached ? ExitCode.SUCCESS : code);
}

/** Makes an error of a process that ends with the code 0 before the command reached its end. */
export function watchEnd(args: readonly string[]): void {
  const command = args.find((arg) => !arg.startsWith("-")) ?? "";
  process.once("exit", (code) => {
    if (reached || code !== 0) return;
    // Not the logger: this is the last moment of the process, and the message has to be written now.
    console.error(
      `\n${`gwen ${command}`.trim()} stopped before its end: nothing after this point was done. If it ` +
        "reads gwen.config.ts, look there and in its modules for an `await` that never ends, a call " +
        "to process.exit(), or two modules that each `await` the import of the other.",
    );
    process.exitCode = ExitCode.ERROR_UNKNOWN;
  });
}
