/**
 * Unit tests for command definitions
 * Tests Citty command metadata and args
 */

import type { ArgsDef, CommandDef, Resolvable } from "citty";
import { describe, it, expect } from "vitest";
import prepareCommand from "../../src/commands/prepare.js";
import devCommand from "../../src/commands/dev.js";
import buildCommand from "../../src/commands/build.js";
import lintCommand from "../../src/commands/lint.js";
import formatCommand from "../../src/commands/format.js";

/** The name, the description and the options of a command. citty lets each be a function or a promise. */
async function read<T extends ArgsDef>(name: string, command: CommandDef<T>) {
  const { meta, args } = command;
  if (!meta || !args) throw new Error(`gwen ${name} has no meta or no args`);
  return { meta: await value(meta), args: await value(args) };
}
const isMaker = <T>(it: Resolvable<T>): it is (() => T) | (() => Promise<T>) =>
  typeof it === "function";
const value = async <T>(it: Resolvable<T>): Promise<T> => (isMaker(it) ? it() : it);

const prepare = await read("prepare", prepareCommand);
const dev = await read("dev", devCommand);
const build = await read("build", buildCommand);
const lint = await read("lint", lintCommand);
const format = await read("format", formatCommand);

describe("Command definitions", () => {
  describe("prepare command", () => {
    it("should have correct metadata", () => {
      expect(prepare.meta.name).toBe("prepare");
      expect(prepare.meta.description).toContain(".gwen/");
    });

    it("should accept verbose flag", () => {
      expect(prepare.args.verbose).toBeDefined();
      expect(prepare.args.verbose.alias).toBe("v");
    });

    it("should accept debug flag", () => {
      expect(prepare.args.debug).toBeDefined();
    });
  });

  describe("dev command", () => {
    it("should have correct metadata", () => {
      expect(dev.meta.name).toBe("dev");
      expect(dev.meta.description).toContain("development");
    });

    it("should have port option", () => {
      expect(dev.args.port).toBeDefined();
      // In the help only: a `default` would hide the port that the game sets.
      expect(dev.args.port.description).toContain("3000");
    });

    it("should have open flag", () => {
      expect(dev.args.open).toBeDefined();
      expect(dev.args.open.type).toBe("boolean");
    });

    it("should have port alias", () => {
      expect(dev.args.port.alias).toBe("p");
    });
  });

  describe("build command", () => {
    it("should have correct metadata", () => {
      expect(build.meta.name).toBe("build");
      expect(build.meta.description).toContain("production");
    });

    it("should have mode option", () => {
      expect(build.args.mode).toBeDefined();
      expect(build.args.mode.default).toBe("release");
    });

    it("should have outDir option", () => {
      expect(build.args.outDir).toBeDefined();
      // With a default, the command would always win over the config of the game.
      expect(build.args.outDir).not.toHaveProperty("default");
    });

    it("should have dryRun flag", () => {
      expect(build.args.dryRun).toBeDefined();
      expect(build.args.dryRun.type).toBe("boolean");
    });
  });

  describe("lint command", () => {
    it("should have correct metadata", () => {
      expect(lint.meta.name).toBe("lint");
      expect(lint.meta.description).toContain("oxlint");
    });

    it("should have fix flag", () => {
      expect(lint.args.fix).toBeDefined();
    });

    it("should have path option", () => {
      expect(lint.args.path).toBeDefined();
      expect(lint.args.path.default).toBe("src");
    });
  });

  describe("format command", () => {
    it("should have correct metadata", () => {
      expect(format.meta.name).toBe("format");
      expect(format.meta.description).toContain("oxfmt");
    });

    it("should have check flag", () => {
      expect(format.args.check).toBeDefined();
    });

    it("should have path option", () => {
      expect(format.args.path).toBeDefined();
      expect(format.args.path.default).toBe("src");
    });
  });

  describe("global args on all commands", () => {
    const commands = [prepare, dev, build, lint, format];

    commands.forEach((cmd) => {
      it(`${cmd.meta.name} should have verbose flag`, () => {
        expect(cmd.args.verbose).toBeDefined();
      });

      it(`${cmd.meta.name} should have debug flag`, () => {
        expect(cmd.args.debug).toBeDefined();
      });
    });
  });
});
