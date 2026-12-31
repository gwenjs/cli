# gwen lint

Analyser le code source avec [oxlint](https://oxc.rs/docs/guide/usage/linter).

## Utilisation

```bash
gwen lint [options]
```

## Options

| Option   | Type    | Défaut  | Description                                  |
| -------- | ------- | ------- | -------------------------------------------- |
| `--fix`  | boolean | `false` | Corriger automatiquement les erreurs de lint |
| `--path` | string  | `src`   | Chemin à analyser                            |

## Options globales

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés           |
| `--debug`   |       | boolean | Afficher les informations de débogage |

## Exemples

```bash
# Analyser src/
gwen lint

# Analyser et corriger automatiquement
gwen lint --fix

# Analyser un répertoire spécifique
gwen lint --path src/systems
```

## D'où vient `oxlint`

`gwen lint` exécute le `oxlint` du projet, ou d'un dossier au-dessus, sinon celui du `PATH`. Quand il n'y en a pas, la commande donne l'installation à lancer, pour le gestionnaire de paquets du projet, et se termine avec le code 1 :

```
[GWEN:lint] oxlint is not installed
    To repair, run:
      pnpm add -D "oxlint"
```
