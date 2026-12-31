/**
 * prompt — shared readline prompt utility.
 *
 * Provides a thin wrapper around Node's `readline` module so scaffold
 * commands can ask the user for a single string without duplicating the
 * boilerplate.
 *
 * @example
 * ```typescript
 * const name = await promptString("Module name");
 * ```
 */

import readline from "node:readline";
import { ExitCode } from "./constants.js";
import { INTERRUPTED } from "./end.js";
import { logger } from "./logger.js";

/**
 * Stops the command when an answer is missing and there is no terminal to ask it in (a CI job, a
 * script). Without this, the command would stop at the question.
 *
 * @param command - The command, as in its other errors (e.g. `"init"`).
 * @param missing - Every argument or flag that is not given.
 * @param example - A full command that asks nothing.
 */
export function stopWithoutTerminal(command: string, missing: string[], example: string): void {
  if (process.stdin.isTTY || missing.length === 0) return;
  logger.error(
    `[GWEN:${command}] There is no terminal to ask in. Missing: ${missing.join(", ")}. Example: ${example}`,
  );
  process.exit(ExitCode.ERROR_VALIDATION);
}

/**
 * Prompts the user for a single-line string via stdin.
 *
 * @param label - The label shown before the colon (e.g. `"Module name"`).
 * @returns The trimmed answer entered by the user.
 */
export async function promptString(label: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    process.stdout.write(`${label}: `);
    // Ctrl+C and Ctrl+D close the input: there is no answer to wait for.
    let isAnswered = false;
    rl.once("close", () => {
      if (!isAnswered) process.exit(INTERRUPTED);
    });
    rl.once("line", (answer) => {
      isAnswered = true;
      rl.close();
      resolve(answer.trim());
    });
  });
}

/**
 * A single choice item for {@link promptSelect}.
 */
export interface SelectChoice<T extends string> {
  label: string;
  value: T;
}

/**
 * Prompts the user to pick one item from a list using arrow keys and Enter.
 *
 * It needs a terminal: a command calls {@link stopWithoutTerminal} before.
 *
 * @param label   - The question shown above the list.
 * @param choices - Available options; each has a displayed `label` and a returned `value`.
 * @returns The `value` of the selected choice.
 */
export async function promptSelect<T extends string>(
  label: string,
  choices: SelectChoice<T>[],
): Promise<T> {
  return new Promise((resolve) => {
    let index = 0;

    const render = () => {
      process.stdout.write("\x1b[?25l"); // hide cursor
      const lines = choices.map((c, i) => `  ${i === index ? "❯" : " "} ${c.label}`);
      process.stdout.write(`${label}\n${lines.join("\n")}\n`);
    };

    const clear = () => {
      const lineCount = choices.length + 1;
      for (let i = 0; i < lineCount; i++) {
        process.stdout.write("\x1b[1A\x1b[2K");
      }
    };

    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");

    render();

    const onData = (key: string) => {
      if (key === "\u001b[A") {
        index = (index - 1 + choices.length) % choices.length;
        clear();
        render();
      } else if (key === "\u001b[B") {
        index = (index + 1) % choices.length;
        clear();
        render();
      } else if (key === "\r" || key === "\n") {
        process.stdin.removeListener("data", onData);
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdout.write("\x1b[?25h"); // show cursor
        resolve(choices[index]!.value);
      } else if (key === "\u0003") {
        // Ctrl+C
        process.stdin.setRawMode(false);
        process.stdout.write("\x1b[?25h");
        process.exit(INTERRUPTED);
      }
    };

    process.stdin.on("data", onData);
  });
}
