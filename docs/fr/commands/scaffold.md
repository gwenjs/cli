# gwen scaffold

Génère un package de plugin communautaire pour l'écosystème GWEN.

## Sous-commandes

| Sous-commande                                     | Description                                        |
| ------------------------------------------------- | -------------------------------------------------- |
| [`gwen scaffold package`](#gwen-scaffold-package) | Générer un package de plugin communautaire complet |

---

## gwen scaffold package

Génère un package de plugin communautaire complet dans un nouveau répertoire `<nom>/`. Inclut la config TypeScript, le build Vite, le plugin, le composable, l'augmentation de types, le module de build, un test de conformance, `README.md`, `LICENSE` (MIT) et `public-api.snap.json`.

Le package déclare `@gwenjs/core`, `@gwenjs/kit` et `@gwenjs/schema` en peer dependencies (renderer : aussi `@gwenjs/renderer-core`), jamais en dependencies. Chacun est épinglé à une version exacte dans `devDependencies`. `@gwenjs/schema` a la même version que core, et sa plage est toujours `^1.0.0-alpha.0` : `--gwen-version` s'applique aux autres peers. La conformance compare les plages de peers déclarées par égalité stricte de chaîne : un `--gwen-version` personnalisé échoue donc au contrôle `PEER_RANGE`, sauf s'il vaut la plage attendue par ce contrôle.

Un package renderer a aussi `@gwenjs/vite` dans `devDependencies`. Son `vitest.config.ts` utilise `engineEntryAliases()`, et laisse Vite charger `@gwenjs/renderer-core`, qui importe le moteur par `#gwen/*`. Gardez les deux quand vous modifiez ce fichier : sans eux, `pnpm test` s'arrête sur `"#gwen/core" is not defined`, ou sur `Failed to resolve import "#gwen/core"`.

Le nouveau package passe tout de suite chacun de ses contrôles : `build`, `test`, `typecheck`, `lint` et `format:check`. La commande formate les fichiers source avec le `oxfmt` que le package demande, sans configuration. Dans un dossier qui a une configuration de formatage, comme un jeu créé par `gwen init`, `oxfmt` lit cette configuration : exécutez `pnpm format` une fois.

Un kit peut apporter le package : `sideEffects` vaut `false`, donc un jeu qui ne l'utilise pas ne contient rien de son code, et `./module` exporte le type de ses options (`<Name>Config`, renderer : `<Name>Options`).

Utilisez `--renderer` (ou sélectionnez **Renderer package** interactivement) pour générer des templates spécifiques aux renderers qui implémentent le contrat `RendererService` de `@gwenjs/renderer-core`.

### Utilisation

```bash
gwen scaffold package [nom] [options]
```

### Arguments

| Argument | Requis | Description                                      |
| -------- | ------ | ------------------------------------------------ |
| `nom`    | Non    | Nom du package en kebab-case (demandé si absent) |

### Options

| Option           | Type    | Défaut           | Description                                                 |
| ---------------- | ------- | ---------------- | ----------------------------------------------------------- |
| `--scope`        | string  | —                | scope npm du package généré (ex. `myorg` ou `@myorg`)       |
| `--renderer`     | boolean | demandé          | Générer un package renderer (Canvas, WebGL, Three.js, etc.) |
| `--gwen-version` | string  | `^1.0.0-alpha.0` | Plage de version peer dependency GWEN                       |
| `--with-ci`      | boolean | demandé          | Inclure les workflows GitHub Actions CI + publish           |
| `--with-docs`    | boolean | demandé          | Inclure la documentation VitePress                          |

`--no-renderer`, `--no-with-ci` et `--no-with-docs` répondent non. Sans terminal (un job de CI, un script), rien n'est demandé, et les réponses envoyées par un pipe ne sont pas lues : s'il manque le nom ou une de ces trois réponses, la commande n'écrit rien, sort avec le code 4 et nomme ce qui manque.

### Structure — package standard

```
<nom>/
├── package.json              ← peers : core, kit, schema
├── README.md
├── LICENSE
├── public-api.snap.json      ← noms exportés, vérifiés par gwen-conformance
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

### Structure — package renderer

Généré avec `--renderer` ou en sélectionnant **Renderer package** interactivement.

```
<nom>/
├── package.json              ← peers : core, kit, schema, renderer-core
├── README.md
├── LICENSE
├── public-api.snap.json      ← noms exportés, vérifiés par gwen-conformance
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
├── tests/
│   ├── conformance.test.ts   ← valide le contrat RendererService
│   └── plugin.conformance.test.ts  ← lance les règles plugin avec l'hôte de rendu
└── src/
    ├── index.ts
    ├── types.ts              ← RendererOptions avec layers
    ├── renderer-service.ts   ← stub defineRendererService
    ├── plugin.ts             ← s'enregistre sur le layer manager, flush dans engine:render
    ├── composables.ts        ← composable useMyRenderer()
    ├── augment.ts            ← augmentation GwenProvides
    └── module.ts             ← entrée defineGwenModule
```

### Exemples

```bash
# Package standard (sélection de type interactive)
gwen scaffold package my-plugin

# Package renderer via flag (sans prompt)
gwen scaffold package my-renderer --renderer

# Avec CI et docs
gwen scaffold package my-plugin --with-ci --with-docs

# Fixer la version GWEN
gwen scaffold package my-plugin --gwen-version "^1.0.0-alpha.0"

# Générer un package avec scope
gwen scaffold package my-plugin --scope myorg
# → crée @myorg/gwen-my-plugin
```

### Étapes après le scaffold d'un renderer

1. `cd <nom> && pnpm install`
2. Implémenter `mount`, `unmount`, `resize`, `flush` dans `src/renderer-service.ts`
3. Exécuter `pnpm build && pnpm test` — la suite de conformance doit passer avant la publication
4. Enregistrer dans `gwen.config.ts` :

```ts
import { defineConfig } from "@gwenjs/app";
import renderer from "@<scope>/gwen-<nom>/module";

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
