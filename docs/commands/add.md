# gwen add

Install a GWEN module package using the project's package manager, then automatically register it in `gwen.config.ts`.

## Usage

```bash
gwen add <module> [options]
```

## Arguments

| Argument | Required | Description                                    |
| -------- | -------- | ---------------------------------------------- |
| `module` | ✅       | Module package name (e.g. `@gwenjs/physics2d`) |

## Options

| Option      | Type    | Default | Description                                                                                                                                                       |
| ----------- | ------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dev`     | boolean | `false` | Install as a `devDependency`                                                                                                                                      |
| `--yes`     | boolean | `false` | Ask nothing: install the single official provider of an unmet service, add the optional packages of a kit, and change the versions of the game that a kit refuses |
| `--without` | string  |         | Optional slots of a kit to leave out, separated by commas. The others are added                                                                                   |

## Examples

```bash
# Install a runtime module
gwen add @gwenjs/physics2d

# Install as devDependency
gwen add @gwenjs/debug --dev

# Accept the proposed provider without a prompt
gwen add @gwenjs/audio --yes
```

## Providers of required services

The module registry lists, for each module, the services it provides and the services it requires. After `gwen add`, the command reads the `requires` of the module and compares it with the modules already in `gwen.config.ts`:

- **Hard service, one official provider.** `gwen add` proposes that provider. Answer yes (or pass `--yes`) and both packages are installed in one run; the provider is listed before the module in `gwen.config.ts`. Outside a terminal, without `--yes`, nothing extra is installed and a line asks you to re-run with `--yes`.
- **Hard service, several providers or a community provider.** The candidates are listed and none is installed. Run `gwen add <package>` to pick one.
- **Optional service.** One info line names the unmet optional services and the registry modules that provide them. Nothing is installed.

A service that no registry entry provides is not reported: the framework installs it at build time, and the build fails with its own error if it is still unprovided.

## The packages that a kit needs

A kit is a module that brings other modules. It lists the packages of these modules in its `peerDependencies`, and the game has to install them. `gwen add` does it, for a kit and for any other module:

```
$ gwen add @me/platformer --yes
Installing @me/platformer …
Installing @gwenjs/physics2d@^1.0.0, @gwenjs/input@^0.2.0 …
Installing @gwenjs/audio@^0.2.0 …
✓ @me/platformer installed and registered.
```

- The packages go in the `package.json` of the game, in the ranges that the kit asks for. Only the kit goes in `gwen.config.ts`.
- **A package of the game that does not go with the kit**, out of its range or in two copies: the command asks before it changes the version. `--yes` accepts. Outside a terminal, without `--yes`, it stops with the exit code 1.
- npm refuses the kit itself in this case, and prints `ERESOLVE`. The command then asks the same question, and installs the kit and the new version together.
- **A copy that the game chose itself**, by a path, an address, `workspace:`, a tag or an override, stays as it is, also with `--yes`. When it is out of the range of the kit, one line says it, and the build accepts it. npm refuses the kit for a path or an address: the command then says why, and stops.
- The package manager can change a package of the game that the command did not ask to change: npm does it for a tag or a package of the workspace, pnpm for a `link:`, and all of them when you changed its version in the `package.json` with no install. The command then warns, with the version and the folder before and after. The kit is installed.
- A package that the game lists and does not have is installed as the game lists it, also when it is the one that you add. For a tag, npm can take another version: the one of its lock file, or one that goes with the kit. yarn does not install `peerDependencies`, nor does pnpm with `autoInstallPeers: false`: the command adds such a package to the `devDependencies` too, in the same range. With npm and bun, it does so for a package that the `peerDependenciesMeta` of the game mark `optional`: they do not install these. npm writes the range of the version that it installs. With yarn and every pnpm, a plugin that only the `peerDependencies` list goes there too when its version has to change. In a workspace, when only the root lists it, it goes in the `devDependencies` of the root: a kit that the root installs does not see a package of the game. For a game that has its own lock file, it goes in the game. A kit that only a folder above installs does not see it there: the command says it, and installs that kit in the game too, in the version of the folder above. `gwen add <kit>` does it when the game has the plugin already. For a kit that comes from a path or an address, it says where to write it. npm links a folder, and the kit then does not see the plugin: give npm the file that `npm pack` makes. npm, bun and yarn 1 need none of this in a game that the `workspaces` of a `package.json` list: they install in its root.
- **The optional packages of a kit**: the command asks which ones to add, with all of them checked. When one of them brings a kit, it then asks for the optional packages of that kit. `--yes` takes them all. `--without camera,sound` takes all but these, also with `--yes`: give it once, with the names. For a slot that is left out, the config holds `false`: `platformer({ modules: { camera: false } })`. `my-kit.camera` is the slot `camera` of a kit that the slot `my-kit` brings.
- Outside a terminal, for a kit with optional slots, without `--yes` or `--without`, the command stops with the exit code 1. It shows the slots and the command to type. The kit and the packages that it always needs are installed, and the config does not change. It stops too when the config has an error and an optional package is missing, as it cannot read the slots then.
- When the config has the kit already, the command asks only for the slots whose package is missing, and does not change its call. For a slot that you leave out, it stops with the exit code 1 and shows the options to write in that call. After that, run the command again: it can ask for more slots. For a module that another kit brings, `--without` stops too, and shows the options to write in the call of that kit. A slot that the config turns off already is accepted. When the game does not load at the end, the command says why.
- An optional package that no slot of the kit names is not installed. The command shows the line that adds it.
- `gwen.config.ts` is written last. When an install fails, the config does not change, and the command says what is installed. Nothing is removed.
- When the command cannot write in the config, as when `modules` is not a list in the text, or when the code uses the module in another place or leaves it out of the list, it stops with the exit code 1 and shows the lines to write yourself. It is the same when the config does not load with the module, as for a kit that needs options: the config gets its old text back. If the old text cannot be put back, the command says it, and shows the lines to take out. The packages are installed.
- The packages that these packages need are installed too. When two of them ask for versions that do not go together, the command stops.
- **In the repository of the kit itself**, for a game with no `package.json` of its own, `gwen add <kit>` takes the kit of this repository, as an import does. It does not install the kit, only the optional packages that you take. First install the packages that the kit always needs: the command does not add them. It does not check the versions of what the kit needs, optional packages included. When another kit of the config brings this one, the game has to list it, and the command installs it.
- A second run installs nothing twice. A module that the game lists and has is not updated: use your package manager for that. Give the name alone: `gwen add <kit>@1.0.0` stops.

## A plugin that a kit already brings

When a kit of the game already brings the plugin, `gwen add` does not change `gwen.config.ts`: a second entry is not needed. It shows where the options of the plugin go, in the call of the kit:

```
$ gwen add @gwenjs/input
@gwenjs/input is already in the game, brought by @me/platformer. The config is unchanged.
To set its options, write them in gwen.config.ts. Keep the options that are already there.

  platformer({ modules: { input: { /* options */ } } })
```

- With two kits that bring the plugin, there is one line for each. Write each option in one of them only.
- When a module of `src/modules` brings it, the command names that module and shows no line: set the options in its file.
- When the command does not find the call of the kit in the text, as with `...kits`, the line is `{ modules: … }  // for @me/platformer`: put it in the options of that kit.
- When the game loads, the package is installed only when nothing lists it, in the version that the kit runs: another one would be a second copy. When the command does not find that version, it says so and installs nothing. pnpm writes that exact version in the `package.json`: change it there when an update of the kit asks for another one.
- When the build refuses the game because a kit misses the plugin, the command installs it first, with what it needs itself: in the version that the game lists, else the one that the kit runs, else in the range of the kit. The config is unchanged when a kit of the config brings the plugin. If the game still does not load after that, the command stops with the reason and leaves the config as it is. If the plugin is there in a version that the kit refuses, the command asks before it changes that version, or takes `--yes`.
- To know this, the command runs the `setup` of each module, as a build does. For any other error of the config, the command says it, and writes the plugin in the config as usual, except a kit whose optional packages are not there.

## Notes

- A package is listed when the `package.json` of the game has it in a dependency field, `peerDependencies` included, or when one above it does, up to the root of the workspace.
- The package manager is the one of the nearest lock file (npm / pnpm / yarn / bun), from the folder of the game up to the root of its workspace, or of its git repository. When that file is above the game, the command names it. With no lock file, it is npm. In a pnpm workspace, an earlier `gwen add` used npm and left a `package-lock.json` in the game: delete it, else the command keeps npm. When the game is itself the root of a workspace, pnpm and yarn 1 add a package there only with a flag: the command gives it (`-w`, `-W`).
- The same holds for a game in a folder that the workspace does not list. pnpm then adds the game to the lock file of the workspace, and a recent yarn refuses the game. To keep the game apart, give it its own lock file: run the install of the package manager that you want once, in the folder of the game. Two cases need an empty file there first: `pnpm-workspace.yaml` for pnpm in a pnpm workspace, `yarn.lock` for a recent yarn.
- The module is registered in `gwen.config.ts` automatically, as an imported value: `gwen add @gwenjs/physics2d` adds `import physics2d from '@gwenjs/physics2d/module'` and puts `physics2d()` first in the `modules` array. The entries already there stay as they are. Pass the options of the module as the argument of the call: `physics2d({ gravity: 0 })`.
- Run `gwen prepare` after adding a module to regenerate `.gwen/` type definitions.
