/** What the cli says of a promise that is refused while nothing waits for it. */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { parseArgs } from "citty";
import { isRecord } from "../core/types/guards.js";
import { ExitCode } from "./constants.js";
import { logger } from "./logger.js";

/** The folder of the code of the cli: `dist`, or `src`. */
const OWN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") + path.sep;
const FRAME = /^\s+at (?:async )?(?:.* \()?((?:file:\/\/|\/|[A-Za-z]:\\).+):(\d+):\d+\)?$/;
/** How Node says the reason that is not an error. */
const NO_ERROR = /The promise rejected with the reason (".*")\.$/s;

/** An error, also of another context, or made by hand with a stack. */
type ErrorLike = { [key: string]: unknown; stack: unknown; message: unknown };
const isErrorLike = (value: unknown): value is ErrorLike =>
  isRecord(value) && "stack" in value && "message" in value;

/** The file and the line that made the error, out of Node and of gwen. Absent when the stack has none. */
function placeOf({ stack, message }: ErrorLike): string | undefined {
  if (typeof stack !== "string") return undefined;
  // The stack begins with the message, which can hold the trace of another process.
  const text = String(message);
  const start = stack.indexOf(text);
  // A message that changed since is not there, or is found in the path of a frame.
  const isHead = start !== -1 && !/^\s+at /m.test(stack.slice(0, start));
  const frames = isHead ? stack.slice(start + text.length) : stack;
  for (const line of frames.split("\n")) {
    if (line.includes("(eval at ")) continue;
    const [, where, row] = FRAME.exec(line) ?? [];
    if (where === undefined) continue;
    const file = where.startsWith("file://") ? fileURLToPath(where) : where;
    // The cli calls all the rest: what comes next did not make the error.
    if (file.startsWith(OWN)) return undefined;
    if (!/[\\/]node_modules[\\/]@gwenjs[\\/]/.test(file)) return `${file}:${row}`;
  }
  return undefined;
}

function textOf(reason: unknown): string {
  if (!isErrorLike(reason)) return typeof reason === "string" ? reason : inspect(reason);
  const { name, code } = reason;
  const message = typeof reason.message === "string" ? reason.message : inspect(reason.message);
  if (code === "ERR_UNHANDLED_REJECTION") {
    const given = NO_ERROR.exec(message)?.[1] ?? message;
    return /^"(#<.+>|\[object .+\])"$/.test(given)
      ? `${given} (of an object, Node does not say what it holds)`
      : given;
  }
  return name === "Error" && message !== "" ? message : [name, message].filter(Boolean).join(": ");
}

/** True when `message` holds `text`, not as a part of a word. */
const says = (message: string, text: string): boolean =>
  message
    .split(text)
    .some(
      (before, i, all) =>
        i + 1 < all.length && !/\w$/.test(before) && !/^\w/.test(all[i + 1] ?? ""),
    );

function describe(reason: unknown): string {
  const said = new Set([textOf(reason)]);
  // Grows while it is read: the error, then its causes and the errors of an `AggregateError`.
  const errors = new Set(isErrorLike(reason) ? [reason] : []);
  for (const holder of errors) {
    const { cause } = holder;
    // A message often holds the one of its cause.
    if (cause && !says(textOf(holder), textOf(cause))) said.add(textOf(cause));
    const inside: unknown[] = Array.isArray(holder.errors) ? holder.errors : [];
    for (const error of inside) said.add(textOf(error));
    for (const held of [cause, ...inside]) if (isErrorLike(held)) errors.add(held);
  }
  const place = [...errors].map(placeOf).find(Boolean);
  return [
    `A promise was refused, and nothing waited for it: ${[...said].join("\nCause: ")}`,
    ...(place === undefined ? [] : [`In ${place}`]),
    "`await` this promise, or catch its error. In a module, `await` it in `setup`: " +
      "`validate` and `features` wait for no promise.",
  ].join("\n");
}

/**
 * Says it in place of Node, which ends the process with the code 1. This event alone changes
 * nothing, and `NODE_OPTIONS` or a listener on `unhandledRejection` can keep it from coming. It also
 * comes when another listener of the game takes the error: Node then does as it did.
 */
export function watchRefusals(args: readonly string[]): void {
  process.on("uncaughtExceptionMonitor", (error, origin) => {
    if (origin !== "unhandledRejection") return;
    if (process.listenerCount("uncaughtException") > 0) return;
    if (process.hasUncaughtExceptionCaptureCallback()) return;
    if (process.listenerCount("uncaughtExceptionMonitor") > 1) return;
    const { debug } = parseArgs([...args], { debug: { type: "boolean" } });
    let said: string;
    try {
      said = describe(error);
    } catch {
      // An error that cannot be read: Node prints what it can.
      return;
    }
    logger.error(debug ? said : `${said}\nAdd --debug to see the whole trace.`);
    // With --debug, Node goes on: it prints the trace, then ends the process.
    if (!debug) process.exit(ExitCode.ERROR_UNKNOWN);
  });
}
