# gwen format

Formater le code source avec [oxfmt](https://oxc.rs).

## Utilisation

```bash
gwen format [options]
```

## Options

| Option    | Type    | Défaut  | Description                                   |
| --------- | ------- | ------- | --------------------------------------------- |
| `--check` | boolean | `false` | Vérifier le formatage sans écrire de fichiers |
| `--path`  | string  | `src`   | Chemin à formater                             |

## Options globales

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés           |
| `--debug`   |       | boolean | Afficher les informations de débogage |

## Exemples

```bash
# Formater src/
gwen format

# Vérification uniquement — aucun fichier modifié (utile en CI)
gwen format --check

# Formater un répertoire spécifique
gwen format --path src/systems
```

## D'où vient `oxfmt`

`gwen format` exécute le `oxfmt` du projet, ou d'un dossier au-dessus, sinon celui du `PATH`. Quand il n'y en a pas, la commande donne l'installation à lancer, pour le gestionnaire de paquets du projet, et se termine avec le code 1 :

```
[GWEN:format] oxfmt is not installed
    To repair, run:
      pnpm add -D "oxfmt"
```

## Notes

- `--check` se termine avec un code non-zéro si un fichier serait modifié. À utiliser en CI pour imposer le formatage.
