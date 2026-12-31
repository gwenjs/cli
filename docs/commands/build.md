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
| `--out-dir` | `-o`  | string  | `dist`    | Output directory. It wins over the config |
| `--dry-run` |       | boolean | `false`   | Check the build, and write no page   |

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
gwen build --out-dir site

# Dry run — no page written, useful for CI validation
gwen build --dry-run --verbose
```

## Your Own Page

A game needs no `index.html`: GWEN makes its page. To set a title, an icon or a font, write an `index.html` at the root of the game. When you set `vite.root`, write it in that folder instead. `gwen dev` shows this page and `gwen build` publishes it.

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
- With `vite.root`, an address that starts with `/` starts from that folder. For `web`, put the icon in `web/assets` and write `/assets/icon.svg`.
- GWEN never writes to this file. Delete it to go back to the page that GWEN makes.

## The Output Folder

`gwen build` writes in `dist`, or in the folder of `vite.build.outDir`. `--out-dir` wins over both. A build never deletes your files:

| Folder | What the build does |
| --- | --- |
| `dist` | Empties it, then writes |
| Another folder of the game: absent, empty, or from a past build | Empties it, then writes |
| Another folder of the game, with other files | Refuses |
| The game, a folder that holds it, `src`, `node_modules`, the `public` folder | Refuses |
| A folder out of the game | Writes, and never empties it: old files of a past build can stay there |

A folder comes from a past build when it has a `gwen-manifest.json`. A link counts as the folder that it leads to. Each build also writes this file in `dist`, whatever its folder: the game reads it there.

## A Game in a Folder of a Site

By default, a game works only at the root of a site, as `https://my-game.example/`. On a host that puts it in a folder, as itch.io does, the page stays blank: its links start at the root. Give Vite a relative `base`:

```ts
// gwen.config.ts
import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  vite: { base: "./" },
});
```

The same `dist` then works in any folder. For itch.io, make a zip of what is **in** `dist`, with `index.html` at its root.

- An image that a file of `src` imports works in any folder. For a file of `public`, write `import.meta.env.BASE_URL + "crate.png"`: `"/crate.png"` is at the root of the site, and is not found.
- The address of the folder must end with `/`. Most hosts add it. On one that shows the page at `/games/my-game`, the page stays blank.

When you know the folder, you can write it: `base: "/games/my-game/"`. The game then works in that folder only.

## Notes

- `Core variant: physics2d` names the engine core of the game: `light`, `physics2d` or `physics3d`. It comes from the modules of the game, or from `engine.variant` when no module names one.
- `dist/assets/` holds the WASM file of that core, and of no other.
- Breaking change: the plugins of the manifest (`virtual:gwen-manifest`) have a `name` and a `type`, and no more `wasmPath` and `jsPath`. These two named files under `./wasm/` that the build does not write.
- Build errors are printed to stderr and the process exits with code 3.
- The code is 0 only when the build reached its end and wrote the page of the game. With `--dry-run`, it writes `gwen-manifest.json` and no page. See [the codes of a command](./#exit-codes).
- `--dry-run` is useful in CI: it checks the config and the output folder.
