/** Any command of the cli in a real terminal: the keys go through the system, as those of an author. */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";

/** Node has no terminal to give to a child. The runner of the CI and macOS have this one. */
const PYTHON = `
import fcntl, json, os, pty, select, struct, sys, termios, time
folder, typed, command = sys.argv[1], json.loads(sys.argv[2]), sys.argv[3:]
child, terminal = pty.fork()
if child == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 50, 200, 0, 0))
    os.chdir(folder)
    os.execvp(command[0], command)
said, read, end, killed = b"", 0, time.time() + 15, False
while True:
    if time.time() > end and not killed:
        killed = True
        os.kill(child, 9)
    if not select.select([terminal], [], [], 0.2)[0]:
        continue
    try:
        part = os.read(terminal, 65536)
    except OSError:
        break
    if not part:
        break
    said += part
    if typed and typed[0]["at"].encode() in said[read:]:
        read = len(said)
        os.write(terminal, typed.pop(0)["keys"].encode())
code = os.waitstatus_to_exitcode(os.waitpid(child, 0)[1])
print(json.dumps({"code": code, "said": said.decode("utf8", "replace"), "left": len(typed)}))
`;

export const CTRL_C = "\u0003";
export const CTRL_D = "\u0004";
export const ESCAPE = "\u001b";

/** The keys to press when the terminal shows `at`. */
export interface Typed {
  readonly at: string;
  readonly keys: string;
}

/**
 * Runs `command` in `folder` to its end. A command that still asks after 15 seconds is killed: its
 * `code` is -9. `left` is how many of `typed` were not pressed, as the terminal never showed `at`.
 */
export async function runInTerminal(folder: string, command: string[], ...typed: Typed[]) {
  const args = ["-c", PYTHON, folder, JSON.stringify(typed), ...command];
  const child = spawn("python3", args, {
    env: { ...process.env, GWEN_CLI_FORCE_JITI: "1", TERM: "xterm-256color" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [answer] = await Promise.all([text(child.stdout), once(child, "close")]);
  const result: { code: number; said: string; left: number } = JSON.parse(answer);
  return result;
}
