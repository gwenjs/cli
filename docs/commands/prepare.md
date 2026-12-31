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
- The project `tsconfig.json` is patched to extend `.gwen/tsconfig.json`. A project `include` list gains `.gwen/types/**/*.d.ts`, so the auto-import globals typecheck. When the file is not valid JSON, or not an object, the command gives a warning and does not change it.

::: warning Deprecated option
`--strict` is deprecated. Hard-fail on module errors is the default behavior since 0.1.0. The flag is accepted but ignored.
:::
