# gwen doctor

Exécuter une série de vérifications de santé du projet et afficher les résultats. Utile pour diagnostiquer les problèmes d'environnement ou de configuration.

## Utilisation

```bash
gwen doctor
```

## Vérifications effectuées

| Vérification              | Ce qui est contrôlé                                                |
| ------------------------- | ------------------------------------------------------------------ |
| Version Node.js           | Node.js 22 (≥ 22.18.0) ou Node.js ≥ 24.3.0 est installé            |
| `gwen.config.ts` existe   | Le fichier de configuration est présent dans le répertoire courant |
| `gwen.config.ts` se parse | La configuration peut être chargée sans erreur                     |
| Paquets des modules       | Chaque plugin demandé par un module est installé, en une seule copie, dans la plage du module |
| Binaire WASM              | Chaque fichier WASM que le `@gwenjs/core` installé exporte est présent |
| Exigences du contrat      | Les modules du jeu s'installent, et chaque service obligatoire demandé par l'un d'eux a un fournisseur parmi eux |

## Exemple de sortie

```
✓ Node.js version: v22.18.0
✓ gwen.config.ts exists: /my-game/gwen.config.ts
✓ gwen.config.ts parses: /my-game/gwen.config.ts
✓ packages of the modules: 2 module(s) checked
✓ WASM binary: ./wasm/light/gwen_core_bg.wasm, ./wasm/physics2d/gwen_core_bg.wasm, ./wasm/physics3d/gwen_core_bg.wasm
✓ contract requirements satisfied: 2 module(s) checked

All checks passed ✓
```

## Réparer les paquets

Un kit demande ses plugins au jeu. Quand l'un d'eux manque, est hors de la plage du kit, ou est là en deux copies, la vérification le nomme, et donne les commandes qui réparent le jeu :

```
✗ packages of the modules: @me/pad is in version 2.0.0, @me/kit asks for ^1.0.0
    To repair, run:
      npm install "@me/pad@^1.0.0"
```

- Un plugin que seules les `peerDependencies` du jeu listent reçoit une commande avec `-D` avec yarn, et avec pnpm quand `autoInstallPeers` est à `false` : ils ne les installent pas. Quand un tel plugin est hors de la plage, tout pnpm la reçoit : sans `-D`, pnpm n'écrit pas la version. Avec yarn, pour un plugin que les `dependencies` listent aussi, la ligne nomme le fichier, et la version à y écrire. npm et bun ne laissent de côté qu'un plugin que les `peerDependenciesMeta` marquent `optional` : il reçoit une commande avec `-D` quand il n'est pas installé, et avec bun quand il est hors de la plage aussi.
- Lancer les commandes dans l'ordre donné, puis `gwen doctor` à nouveau. Elles changent des versions dans `package.json` : les lire d'abord. npm peut les refuser quand le jeu a choisi lui-même une version hors de la plage, comme pour `gwen add`.
- Cette vérification marche aussi quand `gwen.config.ts` ne se charge pas : un plugin manquant en est une cause fréquente. Elle lit alors les modules écrits en toutes lettres dans la liste `modules`.
- Dans un workspace, un `package.json` au-dessus du jeu peut lister le plugin. La ligne nomme alors chaque fichier qui le liste, et la version à y écrire. Quand seules les `peerDependencies` de ce fichier le listent, et que le gestionnaire de paquets ne les installe pas, la commande l'installe dans ce dossier (`--dir` avec pnpm, `--prefix` avec npm, `--cwd` avec yarn et bun), ou dans le jeu quand il a son propre fichier de verrouillage. Pour un tel jeu, la ligne ne nomme pas les fichiers au-dessus : son installation ne les lit pas. Il doit aussi lister son kit : quand seul un dossier au-dessus l'installe, une ligne le dit, et la commande ajoute le kit. Pour un kit qui vient d'un chemin ou d'une adresse, la ligne dit où l'écrire.
- Quand un autre module demande une autre plage, la ligne le dit. Si aucune version ne va aux deux, changer la version de l'un des modules.
- Une version hors de la plage que le jeu a choisie lui-même, par un chemin ou un override, n'est pas signalée, ni un paquet optionnel absent. Deux copies le sont, et la ligne dit quand la réparation prend la place d'un chemin.

## Paquets optionnels éteints

Un kit peut laisser le choix d'un paquet. La vérification des paquets dit lesquels sont éteints, qui a éteint chacun d'eux, le jeu ou un kit, et où. Ce n'est pas une erreur :

```
✓ packages of the modules: 2 module(s) checked
    the game turned off a slot of @me/platformer for @me/camera, at modules.0.modules.camera
```

`modules.0` est le premier module de la liste `modules`. Pour rallumer l'emplacement, y enlever `camera: false`, puis lancer `gwen add` avec le kit. Quand un kit l'a éteint, écrire `camera: {}` à cette place dans les options de votre module. Pour un kit `calm` qui apporte le platformer dans son emplacement `my-kit` : `calm({ modules: { "my-kit": { modules: { camera: {} } } } })`.

## Notes

- Se termine avec le code 1 si une vérification échoue.
- Si `gwen.config.ts` est introuvable, exécuter `gwen init` pour créer un nouveau projet.
- La vérification des exigences regarde tous les modules du jeu, y compris ceux qu'un kit apporte : un plugin d'un kit n'est jamais signalé comme manquant. Elle lance le `setup` de chaque module, comme un build, et donne l'erreur quand les modules ne s'installent pas.
- Quand `gwen.config.ts` est absent ou ne se charge pas, les exigences ne sont pas vérifiées. Les autres vérifications répondent quand même.
- La vérification des exigences lit le registre des modules (cache, réseau, puis la copie embarquée). Un module absent du registre est ignoré. Un service obligatoire qu'aucune entrée du registre ne fournit n'est pas signalé.
- Quand la vérification échoue, chaque ligne nomme le module, le service et les modules du registre qui le fournissent. Lancer `gwen add <package>` pour en ajouter un.
- La vérification WASM demande au `@gwenjs/core` installé dans le dossier du projet où sont ses fichiers WASM (son `exports`), pas à la copie du CLI. Un fichier manquant est nommé dans le message.
- Si un fichier WASM est absent, relancer l'installation du gestionnaire de paquets (`npm install` / `pnpm install`).
