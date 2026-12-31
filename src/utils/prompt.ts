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
import { consola } from "consola";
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

/** Ends the command at a question that has no answer. The question can have hidden the cursor. */
function endAtQuestion(): never {
  if (process.stdout.isTTY) process.stdout.write("\x1b[?25h");
  process.exit(INTERRUPTED);
}

/**
 * Asks a question of `consola`, in a terminal. Ctrl+C, Escape and Ctrl+D end the command there, with
 * the code of Ctrl+C: `consola` alone gives an answer that the author did not choose.
 *
 * @param options - The options of `consola.prompt`. It has other ways to cancel: they are not used.
 * @param state - What the command did before the question. It is said when the command ends there.
 */
export async function ask(
  message: string,
  options: Parameters<typeof consola.prompt>[1],
  state?: string,
): Promise<unknown> {
  const close = (): never => {
    if (state) logger.error(state);
    return endAtQuestion();
  };
  // `consola` does not know Ctrl+D: it closes the input, and the answer never comes.
  const onKey = (_text: unknown, key?: readline.Key) => {
    if (key?.ctrl && key.name === "d") close();
  };
  process.stdin.on("keypress", onKey);
  try {
    return await consola.prompt(message, { ...options, cancel: "reject" });
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "ConsolaPromptCancelledError") return close();
    throw error;
  } finally {
    process.stdin.off("keypress", onKey);
  }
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
    // With a text on the line, `readline` does not close the input on Ctrl+D.
    const onKey = (_text: unknown, key?: readline.Key) => {
      if (key?.ctrl && key.name === "d") rl.close();
    };
    process.stdin.on("keypress", onKey);
    rl.once("close", () => {
      if (!isAnswered) process.exit(INTERRUPTED);
    });
    rl.once("line", (answer) => {
      isAnswered = true;
      process.stdin.off("keypress", onKey);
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
      const chosen = choices[index];
      if (key === "\u001b[A") {
        index = (index - 1 + choices.length) % choices.length;
        clear();
        render();
      } else if (key === "\u001b[B") {
        index = (index + 1) % choices.length;
        clear();
        render();
      } else if (chosen && (key === "\r" || key === "\n")) {
        process.stdin.removeListener("data", onData);
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdout.write("\x1b[?25h"); // show cursor
        resolve(chosen.value);
      } else if (key === "\u0003" || key === "\u0004") {
        // Ctrl+C, Ctrl+D
        process.stdin.setRawMode(false);
        endAtQuestion();
      }
    };

    process.stdin.on("data", onData);
  });
}
