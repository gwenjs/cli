# gwen init

Scaffold a new GWEN game project in a new directory. Creates a complete project structure with TypeScript, Vite, ECS components, systems, and a playable demo scene.

## Usage

```bash
gwen init [name] [options]
```

## Arguments

| Argument | Description                                  |
| -------- | -------------------------------------------- |
| `name`   | Project directory name (prompted if omitted) |

## Options

| Option      | Type   | Description                                                                      |
| ----------- | ------ | -------------------------------------------------------------------------------- |
| `--modules` | string | Comma-separated list of optional modules to install                              |
| `--preset`  | string | Registry preset: its modules, or its [template](#templates) (default: `default`) |

Without a terminal (a CI job, a script), nothing is asked, and answers sent through a pipe are not read: when `name` or `--modules` is missing, the command writes nothing, exits with code 4, and names what is missing. `--modules ""` adds no module. A preset that is a [template](#templates) needs no `--modules`.

## Global Options

| Option      | Alias | Type    | Description            |
| ----------- | ----- | ------- | ---------------------- |
| `--verbose` | `-v`  | boolean | Show detailed logs     |
| `--debug`   |       | boolean | Show debug information |

## Generated Files

Running `gwen init my-game` creates:

```
my-game/
├── package.json
├── tsconfig.json
├── oxlint.json
├── .oxfmtrc.json
├── gwen.config.ts
├── README.md
└── src/
    ├── components/
    │   └── Game.ts
    ├── actors/
    │   ├── Player.ts
    │   └── Asteroid.ts
    ├── prefabs/
    │   ├── Player.ts
    │   ├── Asteroid.ts
    │   └── Bullet.ts
    ├── systems/
    │   ├── Movement.ts
    │   ├── Input.ts         # only when a module provides `input`
    │   ├── Collision.ts
    │   ├── Spawn.ts
    │   └── Render.ts
    └── scenes/
        ├── MenuScene.ts
        ├── GameScene.ts
        └── PauseScene.ts    # only when a module provides `input`
```

The game keeps one position per entity: the `Position` component. The prefab `init` writes it from the spawn props, the systems move it and `Render.ts` draws from it.

`package.json` and `README.md` name the versions of Node that the CLI needs: see [`gwen doctor`](./doctor). On another version, a package manager can print a warning, say nothing, or stop. Yarn 1 stops, at the install and at each script.

## Examples

```bash
# Interactive: prompts for project name
gwen init

# Scaffold into "my-game/" directory
gwen init my-game

# Scaffold with additional modules
gwen init my-game --modules @gwenjs/physics2d,@gwenjs/audio
```

## Optional Modules

When running `gwen init`, you can select optional modules to include in your project. The list is fetched live from the GWEN module registry and may grow over time as the ecosystem expands.

Use `--modules` to skip the interactive prompt and pass a comma-separated list of package names:

```bash
gwen init my-game --modules @gwenjs/physics2d,@gwenjs/audio
```

## In a workspace

When the folder above the new game is in a workspace with a lock file, the last lines of the command name that file. If the workspace does not list the game yet, list it before the install, by its path from the root of the workspace: `games/my-game`, or `games/*`. For a game that is not listed, `pnpm install` installs nothing, a recent yarn refuses, and npm, yarn 1 and bun install in the game only.

To keep the game apart, run the install once in its folder, with the package manager that you want. Two cases need an empty file there first: `pnpm-workspace.yaml` for pnpm in a pnpm workspace, `yarn.lock` for a recent yarn.

## Presets

The modules every new project gets are not hard-coded in the CLI: they come from a preset of the module registry. `gwen init` installs the modules of the `default` preset, each with the version range the registry gives it. A module the registry gives no range for is written as `^<GWEN version>`.

Use `--preset <name>` to choose another preset. An unknown name exits with code 4 and lists the available presets:

```bash
gwen init my-game --preset default
```

If the registry has no `default` preset, `gwen init` warns and installs no preset module. A module named both by the preset and by `--modules` is installed once.

`gwen.config.ts` imports each module from the `./module` export of its package and calls it in `modules`. The options of a module are the argument of its call:

```ts
import { defineConfig } from "@gwenjs/app";
import input from "@gwenjs/input/module";
import physics2d from "@gwenjs/physics2d/module";

export default defineConfig({
  modules: [input(), physics2d({ gravity: 0 })],
});
```

::: info
The starter game moves and fires through the `input` service. When no installed module provides `input`, `gwen init` leaves out `src/systems/Input.ts`, its entry in the scene and the controls of the README: the game then runs without player control.
:::

## Templates

A preset can name a **template** in place of the starter game: a whole small project, kept in the npm package of a kit. `gwen init` fetches the package in a temporary folder, copies its `template/` folder in your project, and removes the temporary folder. In `package.json`, it changes the `name`, and adds the `engines` of the CLI when the template has none. It does not ask which modules you want.

- `--modules` adds modules to the template: in `gwen.config.ts`, and in the dependencies when the template does not have them. The config of the template needs a `modules: []` array for this.
- The project folder must be absent or empty. If not, `gwen init` stops with code 4.
- It needs `npm` and the network. If the package cannot be read, `gwen init` names it, stops with code 1 and writes nothing.

To make a template, put a project that runs in `template/` at the root of your package, with its `package.json` and `gwen.config.ts`, and list `template` in the `files` of the package. In the registry, the preset names the package: `"template": { "npm": "@acme/my-kit", "version": "^0.1.0" }`.

::: warning Name the `.gitignore` of a template `_gitignore`
npm and pnpm never pack a file named `.gitignore`, and they leave out of the package what it ignores. Put `template/_gitignore` in your package: `gwen init` writes it as `.gitignore` in the project. A `_gitignore` in a sub-folder keeps its name. A `.npmrc` is not packed either, and a template cannot bring one.
:::
