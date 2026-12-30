# gwen doctor

Run a suite of project health checks and report the results. Useful for diagnosing environment or setup issues.

## Usage

```bash
gwen doctor
```

## Checks Performed

| Check                   | What it verifies                                        |
| ----------------------- | ------------------------------------------------------- |
| Node.js version         | Node.js 22 (≥ 22.18.0) or Node.js ≥ 24.3.0 is installed |
| `gwen.config.ts` exists | Config file is present in the current directory         |
| `gwen.config.ts` parses | Config can be loaded without errors                     |
| Packages of the modules | Each plugin that a module asks for is installed, in one copy, in the range of the module |
| WASM binary             | Every WASM file that the installed `@gwenjs/core` exports is present |
| Contract requirements   | The modules of the game install, and each hard service that one requires has a provider among them |

## Example Output

```
✓ Node.js version: v22.18.0
✓ gwen.config.ts exists: /my-game/gwen.config.ts
✓ gwen.config.ts parses: /my-game/gwen.config.ts
✓ packages of the modules: 2 module(s) checked
✓ WASM binary: ./wasm/light/gwen_core_bg.wasm, ./wasm/physics2d/gwen_core_bg.wasm, ./wasm/physics3d/gwen_core_bg.wasm
✓ contract requirements satisfied: 2 module(s) checked

All checks passed ✓
```

## Repair the packages

A kit asks the game for its plugins. When one is missing, is out of the range of the kit, or is there in two copies, the check names it, and gives the commands that repair the game:

```
✗ packages of the modules: @me/pad is in version 2.0.0, @me/kit asks for ^1.0.0
    To repair, run:
      npm install "@me/pad@^1.0.0"
```

- A plugin that only the `peerDependencies` of the game list gets a command with `-D` with yarn, and with pnpm when `autoInstallPeers` is `false`: they do not install these. When such a plugin is out of range, every pnpm gets it: with no `-D`, pnpm does not write the version. With yarn, for a plugin that the `dependencies` list too, the line names the file, and the version to write there. npm and bun leave out only a plugin that the `peerDependenciesMeta` mark `optional`: it gets a command with `-D` when it is not installed, and with bun when it is out of range too.
- Run the commands in the order given, then `gwen doctor` again. They change versions in `package.json`: read them first. npm can refuse them when the game chose a version out of range itself, as for `gwen add`.
- This check works when `gwen.config.ts` does not load too: a missing plugin is a common cause. It then reads the modules that are written out in the `modules` list.
- In a workspace, a `package.json` above the game can list the plugin. The line then names each file that lists it, and the version to write there. When only the `peerDependencies` up there list it, and the package manager does not install these, the command installs it in that folder (`--dir` with pnpm, `--prefix` with npm, `--cwd` with yarn and bun), or in the game when the game has its own lock file. For such a game, the line does not name the files above it: its install does not read them. It has to list its kit too: when only a folder above installs it, a line says it, and the command adds the kit. For a kit that comes from a path or an address, the line says where to write it.
- When another module asks for another range, the line says it. If no version goes with both, change the version of one of the modules.
- A version out of range that the game chose itself, by a path or an override, is not reported, nor is an optional package that is absent. Two copies are, and the line says when the repair takes the place of a path.

## Optional packages that are off

A kit can leave you the choice of a package. The check of the packages says which ones are off, who turned each one off, the game or a kit, and where. This is no error:

```
✓ packages of the modules: 2 module(s) checked
    the game turned off a slot of @me/platformer for @me/camera, at modules.0.modules.camera
```

`modules.0` is the first module of the `modules` list. To turn the slot on, take `camera: false` out of there, and run `gwen add` with the kit. When a kit turned it off, write `camera: {}` at that place in the options of your module. For a kit `calm` that brings the platformer in its slot `my-kit`: `calm({ modules: { "my-kit": { modules: { camera: {} } } } })`.

## Notes

- Exits with code 1 if any check fails.
- If `gwen.config.ts` is not found, run `gwen init` to scaffold a new project.
- The requirements check looks at all the modules of the game, the ones that a kit brings too: a plugin of a kit is never reported as missing. It runs the `setup` of each module, as a build does, and gives the error when the modules do not install.
- When `gwen.config.ts` is absent or does not load, the requirements are not checked. The other checks still give their answer.
- The requirements check reads the module registry (cache, network, then the bundled copy). A module that is not in the registry is skipped. A hard service that no registry entry provides is not reported.
- When the check fails, each line names the module, the service, and the registry modules that provide it. Run `gwen add <package>` to add one.
- The WASM check asks the `@gwenjs/core` installed in the project folder where its WASM files are (its `exports`), not the copy of the CLI. A missing file is named in the message.
- If a WASM file is missing, run your package manager install (`npm install` / `pnpm install`) again.
