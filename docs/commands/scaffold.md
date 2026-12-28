# gwen scaffold

Scaffold a community plugin package for the GWEN ecosystem.

## Subcommands

| Subcommand                                        | Description                         |
| ------------------------------------------------- | ----------------------------------- |
| [`gwen scaffold package`](#gwen-scaffold-package) | Generate a community plugin package |

---

## gwen scaffold package

Generate a complete community plugin package in a new `<name>/` directory. Includes TypeScript config, Vite build setup, plugin factory, composable, type augmentation, build-time module, a conformance test, `README.md`, `LICENSE` (MIT) and `public-api.snap.json`.

The package declares `@gwenjs/core`, `@gwenjs/kit` and `@gwenjs/schema` as peer dependencies (renderer: also `@gwenjs/renderer-core`), never as dependencies. Each is pinned to an exact version in `devDependencies`. `@gwenjs/schema` is versioned with core, and its range is always `^1.0.0-alpha.0`: `--gwen-version` applies to the other peers. The conformance check compares the declared peer ranges by strict string equality, so a custom `--gwen-version` fails its `PEER_RANGE` check unless it is the range the check expects.

A renderer package also has `@gwenjs/vite` in `devDependencies`. Its `vitest.config.ts` uses `engineEntryAliases()`, and lets Vite load `@gwenjs/renderer-core`, which imports the engine as `#gwen/*`. Keep both when you edit this file: without them, `pnpm test` stops at `"#gwen/core" is not defined`, or at `Failed to resolve import "#gwen/core"`.

The new package passes each of its own checks at once: `build`, `test`, `typecheck`, `lint` and `format:check`. The command formats the source files with the `oxfmt` that the package asks for, with no config. In a folder that has a formatter config, as a game made by `gwen init`, `oxfmt` reads that config: run `pnpm format` once.

A kit can bring the package: `sideEffects` is `false`, so a game that does not use it holds none of its code, and `./module` exports the type of its options (`<Name>Config`, renderer: `<Name>Options`).

Use `--renderer` (or select **Renderer package** interactively) to generate renderer-specific templates that implement the `RendererService` contract from `@gwenjs/renderer-core`.

### Usage

```bash
gwen scaffold package [name] [options]
```

### Arguments

| Argument | Required | Description                                      |
| -------- | -------- | ------------------------------------------------ |
| `name`   | No       | Package name in kebab-case (prompted if omitted) |

### Options

| Option           | Type    | Default          | Description                                                    |
| ---------------- | ------- | ---------------- | -------------------------------------------------------------- |
| `--scope`        | string  | —                | npm scope for the generated package (e.g. `myorg` or `@myorg`) |
| `--renderer`     | boolean | prompted         | Scaffold a renderer package (Canvas, WebGL, Three.js, etc.)    |
| `--gwen-version` | string  | `^1.0.0-alpha.0` | GWEN peer dependency version range                             |
| `--with-ci`      | boolean | prompted         | Include GitHub Actions CI + publish workflows                  |
| `--with-docs`    | boolean | prompted         | Include VitePress documentation                                |

`--no-renderer`, `--no-with-ci` and `--no-with-docs` answer no. Without a terminal (a CI job, a script), nothing is asked, and answers sent through a pipe are not read: when the name or one of these three answers is missing, the command writes nothing, exits with code 4, and names what is missing.

### Standard Package Structure

```
<name>/
├── package.json              ← peers: core, kit, schema
├── README.md
├── LICENSE
├── public-api.snap.json      ← exported names, checked by gwen-conformance
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
├── tests/
│   ├── <name>.test.ts
│   └── plugin.conformance.test.ts
└── src/
    ├── index.ts
    ├── types.ts
    ├── plugin.ts
    ├── composables.ts
    ├── augment.ts
    └── module.ts
```

### Renderer Package Structure

Generated when `--renderer` is passed or **Renderer package** is selected interactively.

```
<name>/
├── package.json              ← peers: core, kit, schema, renderer-core
├── README.md
├── LICENSE
├── public-api.snap.json      ← exported names, checked by gwen-conformance
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
├── tests/
│   ├── conformance.test.ts   ← validates the RendererService contract
│   └── plugin.conformance.test.ts  ← runs the plugin rows with the render host
└── src/
    ├── index.ts
    ├── types.ts              ← RendererOptions with layers
    ├── renderer-service.ts   ← defineRendererService stub
    ├── plugin.ts             ← registers on the layer manager, flushes in engine:render
    ├── composables.ts        ← useMyRenderer() composable
    ├── augment.ts            ← GwenProvides augmentation
    └── module.ts             ← defineGwenModule entry point
```

### Examples

```bash
# Standard package (interactive type selection)
gwen scaffold package my-plugin

# Renderer package via flag (no prompt)
gwen scaffold package my-renderer --renderer

# With CI and docs
gwen scaffold package my-plugin --with-ci --with-docs

# Pin GWEN version
gwen scaffold package my-plugin --gwen-version "^1.0.0-alpha.0"

# Generate a scoped package
gwen scaffold package my-plugin --scope myorg
# → creates @myorg/gwen-my-plugin
```

### Next steps after scaffolding a renderer

1. `cd <name> && pnpm install`
2. Implement `mount`, `unmount`, `resize`, `flush` in `src/renderer-service.ts`
3. Run `pnpm build && pnpm test` — the conformance suite must pass before publishing
4. Register in `gwen.config.ts`:

```ts
import { defineConfig } from "@gwenjs/app";
import renderer from "@<scope>/gwen-<name>/module";

export default defineConfig({
  modules: [
    renderer({
      layers: {
        background: { order: 0 },
        game: { order: 10 },
      },
    }),
  ],
});
```
