# @gwenjs/cli

> Command Line Interface for the [GWEN Game Engine](https://github.com/gwenjs/gwen)

[![CI](https://github.com/gwenjs/cli/actions/workflows/ci.yml/badge.svg)](https://github.com/gwenjs/cli/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@gwenjs/cli)](https://www.npmjs.com/package/@gwenjs/cli)
[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-violet.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-gwenjs.github.io%2Fcli-blue)](https://gwenjs.github.io/cli)

## Installation

```bash
# npm
npm install -g @gwenjs/cli

# pnpm
pnpm add -g @gwenjs/cli

# yarn
yarn global add @gwenjs/cli
```

## Usage

```bash
gwen [command] [options]
```

### Global options

| Option      | Alias | Description                           |
| ----------- | ----- | ------------------------------------- |
| `--verbose` | `-v`  | Show detailed logs                    |
| `--debug`   |       | Show debug information (very verbose) |

## Commands

| Command             | Description                                  |
| ------------------- | -------------------------------------------- |
| `gwen init [name]`  | Scaffold a new GWEN game project             |
| `gwen dev`          | Start development server with hot reload     |
| `gwen build`        | Build project for production                 |
| `gwen prepare`      | Generate `.gwen/` (tsconfig + types)         |
| `gwen preview`      | Preview the production build locally         |
| `gwen add <module>` | Install and register a GWEN module           |
| `gwen eject <kit>`  | Copy one actor of a kit into the game        |
| `gwen scaffold`     | Scaffold artefacts (plugin, module, package) |
| `gwen lint`         | Lint source code with oxlint                 |
| `gwen format`       | Format source code with oxfmt                |
| `gwen info`         | Show the modules, then the rest of the config |
| `gwen doctor`       | Run project health checks                    |

📖 **Full reference:** [gwenjs.github.io/cli](https://gwenjs.github.io/cli)

## Quick start

Scaffold a project without installing the CLI globally:

```bash
# npm
npx @gwenjs/cli init my-game

# pnpm
pnpm dlx @gwenjs/cli init my-game

# yarn
yarn dlx @gwenjs/cli init my-game

# bun
bunx @gwenjs/cli init my-game
```

Then start developing:

```bash
cd my-game
pnpm install
gwen prepare
gwen dev
```

## Programmatic API

The package root exports what the `gwen` binary uses, for scripts and tests.

| Area                        | Exports                                                                                                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commands                    | `build`, `prepare`, `dev`, `lint`, `format`                                                                                                                                               |
| Command options and results | `BuildOptions`, `BuildResult`, `PrepareOptions`, `PrepareResult`, `DevOptions`, `LintOptions`, `LintResult`, `FormatOptions`, `FormatResult`                                              |
| Configuration               | `loadGwenConfig`, `findConfigFile`, `LoadConfigResult`, `GwenConfig` (deprecated alias of `ResolvedGwenConfig` from `@gwenjs/app/resolve`), `appendModuleToConfig`, `ConfigWriterOptions` |
| Logging and constants       | `logger`, `setLogLevel`, `LogLevelConfig`, `GLOBAL_ARGS`, `VERSION`, `PACKAGE_NAME`, `ExitCode`                                                                                           |
| Package manager             | `detectPackageManager`, `runInstall`, `PackageManager`, `RunInstallOptions`                                                                                                               |
| Results                     | `Result`, `ok`, `err`, `isOk`, `isErr`, `unwrap`, `map`, `mapErr`, `getOrElse`                                                                                                            |
| Errors                      | `GwenCliError`, `ConfigError`, `BuildError`, `ValidationError`, `DevServerError`, `PrepareError`, `createError`                                                                           |

## Development

```bash
# Install dependencies
pnpm install

# Run tests
pnpm test

# Build
pnpm build

# Docs (dev server)
pnpm docs:dev
```

## License

MPL-2.0
