# gwen lint

Lint source code using [oxlint](https://oxc.rs/docs/guide/usage/linter).

## Usage

```bash
gwen lint [options]
```

## Options

| Option   | Type    | Default | Description          |
| -------- | ------- | ------- | -------------------- |
| `--fix`  | boolean | `false` | Auto-fix lint errors |
| `--path` | string  | `src`   | Path to lint         |

## Global Options

| Option      | Alias | Type    | Description            |
| ----------- | ----- | ------- | ---------------------- |
| `--verbose` | `-v`  | boolean | Show detailed logs     |
| `--debug`   |       | boolean | Show debug information |

## Examples

```bash
# Lint src/
gwen lint

# Lint and auto-fix
gwen lint --fix

# Lint a specific directory
gwen lint --path src/systems
```

## Where `oxlint` comes from

`gwen lint` runs the `oxlint` of the project, or of a folder above it, else the one of the `PATH`. When there is none, it gives the command that installs it, for the package manager of the project, and ends with the code 1:

```
[GWEN:lint] oxlint is not installed
    To repair, run:
      pnpm add -D "oxlint"
```
