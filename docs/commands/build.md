# gwen build

Build the project for production. Compiles TypeScript, bundles assets, and includes WASM support.

## Usage

```bash
gwen build [options]
```

## Options

| Option      | Alias | Type    | Default   | Description                          |
| ----------- | ----- | ------- | --------- | ------------------------------------ |
| `--mode`    |       | string  | `release` | Build mode: `release` or `debug`     |
| `--out-dir` | `-o`  | string  | `dist`    | Output directory                     |
| `--dry-run` |       | boolean | `false`   | Simulate build without writing files |

## Global Options

| Option      | Alias | Type    | Description            |
| ----------- | ----- | ------- | ---------------------- |
| `--verbose` | `-v`  | boolean | Show detailed logs     |
| `--debug`   |       | boolean | Show debug information |

## Examples

```bash
# Production build (default)
gwen build

# Debug build
gwen build --mode debug

# Custom output directory
gwen build --out-dir public

# Dry run — no files written, useful for CI validation
gwen build --dry-run --verbose
```

## Notes

- `Core variant: physics2d` names the engine core of the game: `light`, `physics2d` or `physics3d`. It comes from the modules of the game, or from `engine.variant` when no module names one.
- `dist/assets/` holds the WASM file of that core, and of no other.
- A game reads the manifest of its build with `import manifest from "virtual:gwen-manifest"`: `version`, `builtAt`, `engine`, and `name` and `type` of each plugin.
- Breaking change: the plugins of the manifest no longer have `wasmPath` and `jsPath`. They named files under `./wasm/` that the build does not write.
- Build errors are printed to stderr and the process exits with code 3.
- `--dry-run` is useful for CI validation without side effects.
