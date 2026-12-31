# gwen prepare

Generate the `.gwen/` directory containing TypeScript configuration and type definitions for your project. Run this after changing `gwen.config.ts`.

## Usage

```bash
gwen prepare [options]
```

## Options

| Option     | Type    | Description                                                    |
| ---------- | ------- | -------------------------------------------------------------- |
| `--strict` | boolean | **Deprecated.** Hard-fail on module errors is now the default. |

## Global Options

| Option      | Alias | Type    | Description            |
| ----------- | ----- | ------- | ---------------------- |
| `--verbose` | `-v`  | boolean | Show detailed logs     |
| `--debug`   |       | boolean | Show debug information |

## Generated Files

```
.gwen/
├── index.html
├── tsconfig.json
└── types/
    └── (generated type definitions)
```

## Examples

```bash
# Generate .gwen/ files
gwen prepare

# With detailed output
gwen prepare --verbose
```

## Notes

- Errors during generation are printed and the process exits with code 4.
- Run `gwen prepare` after every change to `gwen.config.ts`.
- Each module is loaded from the `./module` export of its package, found under the project directory.
- `.gwen/index.html` is the page of a game that has no `index.html` at its root. The command writes it again each time: do not edit it. To change the title or the icon, [write your own page](./build#your-own-page).
- That page fills the window: `html` and `body` have a height of `100%` and no margin. Any CSS that the game imports wins over this style.
- The project `tsconfig.json` is patched to extend `.gwen/tsconfig.json`. When it extends [a base of yours](#a-base-tsconfig-of-yours), the base stays. A project `include` list gains `.gwen/types/**/*.d.ts`, so the auto-import globals typecheck. The command only adds its lines: your comments and your layout stay. When it cannot read the file, a warning gives the lines to add, and the file does not change.

### A base tsconfig of yours

When `extends` already has a base, the command adds its own file after it, and says so:

```json
{ "extends": ["./base.json", "./.gwen/tsconfig.json"] }
```

The last file of the list wins. The options that only your base has stay, such as `paths`. For the options that both have, such as `strict`, `target` and `lib`, the ones of GWEN win. An `include` of the base gives way too.

- To change one option, write it in `tsconfig.json` itself: it wins over the whole list.
- To make your base win, write `"./.gwen/tsconfig.json"` first. The command does not change a list that has it. With an `include` in your base, write your own in `tsconfig.json`, with `.gwen/types/**/*.d.ts` in it.

An `extends` that is not a path or a list of paths gets a warning, and the file does not change.

### A module that does not work

Vite builds the game, so `.gwen/tsconfig.json` has `"moduleResolution": "bundler"` and `"verbatimModuleSyntax": true`. TypeScript refuses `"module": "nodenext"` with the first, and `"commonjs"` with the second. `tsc --init` writes `"nodenext"`. The command warns of such a line and leaves it: take it out. It also warns when the line is in a base that comes after `.gwen/tsconfig.json`.

::: warning Deprecated option
`--strict` is deprecated. Hard-fail on module errors is the default behavior since 0.1.0. The flag is accepted but ignored.
:::
