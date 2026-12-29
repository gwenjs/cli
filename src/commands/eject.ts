/**
 * `gwen eject <kit> [actor]`: copies one actor of an installed kit into `src/actors/`, and shows the
 * import to change.
 */

import { defineCommand } from "citty";
import { eject, EjectError, type ImportChange } from "../core/eject.js";
import { ExitCode } from "../utils/constants.js";
import { logger } from "../utils/logger.js";

const shown = ({ at, before, after }: ImportChange): string =>
  [at, before.replace(/^/gm, "  - "), after.join("\n").replace(/^/gm, "  + ")].join("\n");

export const ejectCommand = defineCommand({
  meta: { name: "eject", description: "Copy one actor of a kit into src/actors, to change it" },
  args: {
    kit: { type: "positional", description: "Package name of the kit", required: true },
    actor: {
      type: "positional",
      description: "Name of the actor. Without it, the command lists those of the kit",
      required: false,
    },
  },
  async run({ args }) {
    try {
      const { file, from, changes } = await eject(process.cwd(), args.kit, args.actor);
      logger.success(`${file} is yours now.`);
      const line = (path: string) => `import { ${args.actor} } from "${path}";`;
      const after = [line(`../actors/${args.actor}`)];
      const scene = { at: "src/scenes/", before: line(from), after };
      const [title, lines] =
        changes.length > 0
          ? ["To use it, change its import:", changes]
          : ["No file of src/ imports it by its name. In a scene, it is:", [scene]];
      logger.log(`\n${title}\n\n${lines.map(shown).join("\n\n")}\n`);
    } catch (error) {
      if (!(error instanceof EjectError)) throw error;
      logger.error(`[GWEN:eject] ${error.message}`);
      process.exit(ExitCode.ERROR_VALIDATION);
    }
  },
});
