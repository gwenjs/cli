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

| Option  | Type    | Default | Description                                                         |
| ------- | ------- | ------- | ------------------------------------------------------------------- |
| `--dev` | boolean | `false` | Install as a `devDependency`                                        |
| `--yes` | boolean | `false` | Install the single official provider of an unmet service, no prompt |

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

## Notes

- The package manager is auto-detected (npm / pnpm / yarn / bun).
- The module is registered in `gwen.config.ts` automatically, as an imported value: `gwen add @gwenjs/physics2d` adds `import physics2d from '@gwenjs/physics2d/module'` and puts `physics2d()` first in the `modules` array. The entries already there stay as they are. Pass the options of the module as the argument of the call: `physics2d({ gravity: 0 })`.
- Run `gwen prepare` after adding a module to regenerate `.gwen/` type definitions.
