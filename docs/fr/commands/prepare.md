# gwen prepare

Générer le répertoire `.gwen/` contenant la configuration TypeScript et les définitions de types pour le projet. À exécuter après chaque modification de `gwen.config.ts`.

## Utilisation

```bash
gwen prepare [options]
```

## Options

| Option     | Type    | Description                                                           |
| ---------- | ------- | --------------------------------------------------------------------- |
| `--strict` | boolean | **Déprécié.** Le comportement strict est désormais activé par défaut. |

## Options globales

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés           |
| `--debug`   |       | boolean | Afficher les informations de débogage |

## Fichiers générés

```
.gwen/
├── index.html
├── tsconfig.json
└── types/
    └── (définitions de types générées)
```

## Exemples

```bash
# Générer les fichiers .gwen/
gwen prepare

# Avec sortie détaillée
gwen prepare --verbose
```

## Notes

- Les erreurs de génération sont affichées et le processus se termine avec le code 4.
- Exécuter `gwen prepare` après chaque modification de `gwen.config.ts`.
- Chaque module est chargé depuis l'export `./module` de son paquet, cherché dans le répertoire du projet.
- `.gwen/index.html` est la page d'un jeu qui n'a pas d'`index.html` à sa racine. La commande la réécrit à chaque fois : ne pas la modifier. Pour changer le titre ou l'icône, [écrire sa propre page](./build#votre-propre-page).
- Cette page remplit la fenêtre : `html` et `body` ont une hauteur de `100%` et aucune marge. Tout CSS importé par le jeu l'emporte sur ce style.
- Le `tsconfig.json` du projet est patché pour étendre `.gwen/tsconfig.json`. Quand il étend [une base à vous](#une-base-tsconfig-a-vous), la base reste. Une liste `include` du projet reçoit `.gwen/types/**/*.d.ts`, pour que les globaux d'auto-import passent le typecheck. Quand le fichier n'est pas du JSON valide, ou pas un objet, la commande donne un avertissement et ne le change pas.

### Une base tsconfig à vous

Quand `extends` a déjà une base, la commande ajoute son fichier après elle, et le dit :

```json
{ "extends": ["./base.json", "./.gwen/tsconfig.json"] }
```

Le dernier fichier de la liste gagne. Les options que seule votre base contient restent, comme `paths`. Pour les options présentes dans les deux, comme `strict`, `target` et `lib`, celles de GWEN gagnent. Un `include` de la base cède aussi sa place.

- Pour changer une option, l'écrire dans `tsconfig.json` lui-même : elle gagne sur toute la liste.
- Pour que votre base gagne, écrire `"./.gwen/tsconfig.json"` en premier. La commande ne change pas une liste qui le contient. Si votre base a un `include`, écrire le vôtre dans `tsconfig.json`, avec `.gwen/types/**/*.d.ts` dedans.

Un `extends` qui n'est pas un chemin ou une liste de chemins donne un avertissement, et le fichier ne change pas.

::: warning Option dépréciée
`--strict` est déprécié. Le comportement strict est activé par défaut depuis la version 0.1.0. L'option est acceptée mais ignorée.
:::
