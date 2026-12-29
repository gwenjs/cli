# gwen eject

Copier un acteur d'un kit dans le jeu, pour le modifier. Le reste du jeu reste sur le kit.

## Utilisation

```bash
gwen eject <kit> [actor]
```

Sans `actor`, la commande liste les acteurs du kit. Le kit est un package installé.

## Exemple

```
$ gwen eject @gwenjs/platformer-2d Hero
✔ src/actors/Hero.ts is yours now.

To use it, change its import:

src/scenes/Level.ts:7
  - import { Hero } from "@gwenjs/platformer-2d/player";
  + import { Hero } from "../actors/Hero";
```

La commande montre chaque ligne de `src/` qui importe ou exporte l'acteur par son nom. Elle n'en change aucune : c'est à vous de le faire. D'ici là, la scène joue encore l'acteur du kit.

Le fichier appelle seulement les parties publiques du kit. Vous pouvez le modifier, ou remplacer ses parties une par une. Une mise à jour du kit ne change pas votre fichier. Sa première ligne dit de quelle version du kit il vient.

Le fichier est sous la licence que son kit lui donne, qui peut être différente de celle du kit. Pour `@gwenjs/platformer-2d`, c'est [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) : utilisez-le pour tout, sans condition. Le kit qu'il importe reste sous MPL-2.0. Pour un autre kit, lisez son README.

## Quand elle s'arrête

Elle n'écrit alors rien, et son code de sortie est `4`.

- `… is not installed in this game` : lancez `gwen add <kit>`, depuis le dossier du jeu.
- `… has no actor Boss to copy. It has: …` : prenez un nom de la liste.
- `src/actors/Hero.ts is already there` : renommez ou retirez votre fichier. La commande n'en écrase jamais un.

## Pour l'auteur d'un kit

Lister les acteurs dans le `package.json` du kit, et livrer un fichier pour chacun :

```json
"gwen": {
  "eject": { "Hero": { "file": "./dist/eject/Hero.ts", "from": "@me/my-kit/player" } }
}
```

- `file` est le fichier à copier, dans le package. La commande le copie tel quel : il ne doit donc importer que des entrées publiques, et aucun chemin relatif.
- `from` est l'entrée qui exporte l'acteur. La commande la cherche dans les imports du jeu.
- Dans `defineActor`, donner à l'acteur du fichier un autre nom que celui du kit : le moteur garde un seul acteur par nom.
- Dire la licence de la copie, dans le README du kit et en haut de chaque fichier.
