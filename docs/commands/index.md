# Commands

Complete reference for all `gwen` CLI commands.

## Installation

Install the CLI globally to use the `gwen` command anywhere:

::: code-group

```bash [npm]
npm install -g @gwenjs/cli
```

```bash [pnpm]
pnpm add -g @gwenjs/cli
```

```bash [yarn]
yarn global add @gwenjs/cli
```

:::

Or run it directly without installing:

::: code-group

```bash [npx]
npx @gwenjs/cli <command>
```

```bash [pnpm dlx]
pnpm dlx @gwenjs/cli <command>
```

```bash [yarn dlx]
yarn dlx @gwenjs/cli <command>
```

:::

## Global Options

Available on every command:

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--verbose` | `-v`  | boolean | Show detailed logs                    |
| `--debug`   |       | boolean | Show debug information (very verbose) |

## Exit Codes

A command ends with the code 0 only when it reached its end. When it stops before, it says so and ends with the code 1. If it reads the config, look in `gwen.config.ts` and in its modules for:

- an `await` that never ends
- a call to `process.exit()`
- two modules that each `await` the `import()` of the other

A promise that is refused while nothing waits for it also stops a command, with the code 1. If the game has its own listener for these errors on `process`, the command says nothing and Node does as usual. The message gives the error and its causes, with the file and the line when they are known. `validate` and `features` of a module wait for no promise: `await` it in `setup`, or catch its error. Add `--debug` to see the whole trace.

Ctrl+C ends a server that runs (`gwen dev`, `gwen preview`) with the code 0. While any other command works, Ctrl+C ends it with the code 130.

Ctrl+C or Ctrl+D at a question ends the command with the code 130 too, and nothing after the question is done. `gwen init` then writes no file. `gwen add` installs nothing more, does not change the config, and says what is installed. Escape does the same, but not in `gwen scaffold`.

## All Commands

| Command                       | Description                                    |
| ----------------------------- | ---------------------------------------------- |
| [`gwen init`](./init)         | Scaffold a new GWEN game project               |
| [`gwen dev`](./dev)           | Start development server with hot reload       |
| [`gwen build`](./build)       | Build project for production                   |
| [`gwen prepare`](./prepare)   | Generate `.gwen/` directory (tsconfig + types) |
| [`gwen preview`](./preview)   | Preview the production build locally           |
| [`gwen add`](./add)           | Install and register a GWEN module             |
| [`gwen eject`](./eject)       | Copy one actor of a kit into the game          |
| [`gwen scaffold`](./scaffold) | Scaffold artefacts (plugin, module, package)   |
| [`gwen lint`](./lint)         | Lint source code with oxlint                   |
| [`gwen format`](./format)     | Format source code with oxfmt                  |
| [`gwen info`](./info)         | Show the modules, then the rest of the config |
| [`gwen doctor`](./doctor)     | Run project health checks                      |
