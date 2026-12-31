# gwen format

Format source code using [oxfmt](https://oxc.rs).

## Usage

```bash
gwen format [options]
```

## Options

| Option    | Type    | Default | Description                            |
| --------- | ------- | ------- | -------------------------------------- |
| `--check` | boolean | `false` | Check formatting without writing files |
| `--path`  | string  | `src`   | Path to format                         |

## Global Options

| Option      | Alias | Type    | Description            |
| ----------- | ----- | ------- | ---------------------- |
| `--verbose` | `-v`  | boolean | Show detailed logs     |
| `--debug`   |       | boolean | Show debug information |

## Examples

```bash
# Format src/
gwen format

# Check only — no files written (useful for CI)
gwen format --check

# Format a specific directory
gwen format --path src/systems
```

## Where `oxfmt` comes from

`gwen format` runs the `oxfmt` of the project, or of a folder above it, else the one of the `PATH`. When there is none, it gives the command that installs it, for the package manager of the project, and ends with the code 1:

```
[GWEN:format] oxfmt is not installed
    To repair, run:
      pnpm add -D "oxfmt"
```

## Notes

- `--check` exits with a non-zero code if any file would be changed. Use it in CI pipelines to enforce formatting.
