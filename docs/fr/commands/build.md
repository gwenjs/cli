# gwen build

Compiler le projet pour la production. Compile TypeScript, bundle les assets et inclut le support WASM.

## Utilisation

```bash
gwen build [options]
```

## Options

| Option      | Alias | Type    | Défaut    | Description                              |
| ----------- | ----- | ------- | --------- | ---------------------------------------- |
| `--mode`    |       | string  | `release` | Mode de build : `release` ou `debug`     |
| `--out-dir` | `-o`  | string  | `dist`    | Répertoire de sortie                     |
| `--dry-run` |       | boolean | `false`   | Simuler le build sans écrire de fichiers |

## Options globales

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés           |
| `--debug`   |       | boolean | Afficher les informations de débogage |

## Exemples

```bash
# Build de production (défaut)
gwen build

# Build de débogage
gwen build --mode debug

# Répertoire de sortie personnalisé
gwen build --out-dir public

# Simulation sans écriture de fichiers (utile en CI)
gwen build --dry-run --verbose
```

## Notes

- `Core variant: physics2d` nomme le cœur du moteur du jeu : `light`, `physics2d` ou `physics3d`. Il vient des modules du jeu, ou de `engine.variant` quand aucun module n'en nomme un.
- `dist/assets/` contient le fichier WASM de ce cœur, et d'aucun autre.
- Un jeu lit le manifeste de son build avec `import manifest from "virtual:gwen-manifest"` : `version`, `builtAt`, `engine`, puis `name` et `type` de chaque plugin.
- Rupture : les plugins du manifeste n'ont plus `wasmPath` ni `jsPath`. Ils nommaient des fichiers sous `./wasm/` que le build n'écrit pas.
- Les erreurs de build sont affichées sur stderr et le processus se termine avec le code 3.
- `--dry-run` est utile pour la validation en CI sans effets de bord.
