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

## Your Own Page

A game needs no `index.html`: GWEN makes its page. To set a title, an icon or a font, write an `index.html` at the root of the game. `gwen dev` shows this page and `gwen build` publishes it.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My game</title>
    <link rel="icon" href="/src/assets/icon.svg" />
    <style>
      html,
      body {
        margin: 0;
        height: 100%;
      }
    </style>
  </head>
  <body></body>
</html>
```

- GWEN adds the script that starts the game: you do not need to write it.
- Keep the `height`: without it, the page has no room to draw the game.
- GWEN never writes to this file. Delete it to go back to the page that GWEN makes.

## Notes

- `Core variant: physics2d` names the engine core of the game: `light`, `physics2d` or `physics3d`. It comes from the modules of the game, or from `engine.variant` when no module names one.
- `dist/assets/` holds the WASM file of that core, and of no other.
- Breaking change: the plugins of the manifest (`virtual:gwen-manifest`) have a `name` and a `type`, and no more `wasmPath` and `jsPath`. These two named files under `./wasm/` that the build does not write.
- Build errors are printed to stderr and the process exits with code 3.
- The code is 0 only when the build reached its end and wrote the page of the game. With `--dry-run`, it writes nothing. See [the codes of a command](./#exit-codes).
- `--dry-run` is useful for CI validation without side effects.
