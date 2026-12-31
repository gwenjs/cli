# gwen add

Installer un module GWEN avec le gestionnaire de paquets du projet et l'enregistrer automatiquement dans `gwen.config.ts`.

## Utilisation

```bash
gwen add <module> [options]
```

## Arguments

| Argument | Requis | Description                                         |
| -------- | ------ | --------------------------------------------------- |
| `module` | ✅     | Nom du package du module (ex : `@gwenjs/physics2d`) |

## Options

| Option      | Type    | Défaut  | Description                                                                                                                                                                |
| ----------- | ------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dev`     | boolean | `false` | Installer comme `devDependency`                                                                                                                                            |
| `--yes`     | boolean | `false` | Ne rien demander : installer l'unique fournisseur officiel d'un service manquant, ajouter les paquets optionnels d'un kit, et changer les versions du jeu qu'un kit refuse |
| `--without` | string  |         | Emplacements optionnels d'un kit à laisser de côté, séparés par des virgules. Les autres sont ajoutés                                                                      |

## Exemples

```bash
# Installer un module de runtime
gwen add @gwenjs/physics2d

# Installer comme devDependency
gwen add @gwenjs/debug --dev

# Accepter le fournisseur proposé sans question
gwen add @gwenjs/audio --yes
```

## Fournisseurs des services requis

Le registre des modules indique, pour chaque module, les services qu'il fournit et ceux qu'il requiert. Après `gwen add`, la commande lit les `requires` du module et les compare aux modules déjà présents dans `gwen.config.ts` :

- **Service obligatoire, un seul fournisseur officiel.** `gwen add` propose ce fournisseur. Répondre oui (ou passer `--yes`) installe les deux paquets en une fois ; le fournisseur est placé avant le module dans `gwen.config.ts`. Hors terminal, sans `--yes`, rien de plus n'est installé et une ligne demande de relancer avec `--yes`.
- **Service obligatoire, plusieurs fournisseurs ou un fournisseur communautaire.** Les candidats sont listés et aucun n'est installé. Lancer `gwen add <package>` pour en choisir un.
- **Service optionnel.** Une ligne d'information nomme les services optionnels non fournis et les modules du registre qui les fournissent. Rien n'est installé.

Un service qu'aucune entrée du registre ne fournit n'est pas signalé : le framework l'installe au build, et le build échoue avec sa propre erreur s'il reste sans fournisseur.

## Les paquets dont un kit a besoin

Un kit est un module qui apporte d'autres modules. Il liste les paquets de ces modules dans ses `peerDependencies`, et c'est au jeu de les installer. `gwen add` le fait, pour un kit comme pour tout autre module :

```
$ gwen add @me/platformer --yes
Installing @me/platformer …
Installing @gwenjs/physics2d@^1.0.0, @gwenjs/input@^0.2.0 …
Installing @gwenjs/audio@^0.2.0 …
✓ @me/platformer installed and registered.
```

- Les paquets vont dans le `package.json` du jeu, dans les plages que le kit demande. Seul le kit va dans `gwen.config.ts`.
- **Un paquet du jeu qui ne va pas avec le kit**, hors de sa plage ou en deux copies : la commande demande avant de changer la version. `--yes` accepte. Hors terminal, sans `--yes`, elle s'arrête avec le code de sortie 1.
- npm refuse alors le kit lui-même, et affiche `ERESOLVE`. La commande pose alors la même question, et installe ensemble le kit et la nouvelle version.
- **Une copie que le jeu a choisie lui-même**, par un chemin, une adresse, `workspace:`, un tag ou un override, reste telle quelle, même avec `--yes`. Si elle est hors de la plage du kit, une ligne le dit, et le build l'accepte. npm refuse le kit pour un chemin ou une adresse : la commande dit alors pourquoi, et s'arrête.
- Le gestionnaire de paquets peut changer un paquet du jeu que la commande ne demande pas de changer : npm le fait pour un tag ou un paquet du workspace, pnpm pour un `link:`, et tous quand sa version a changé dans le `package.json` sans installation. La commande avertit alors, avec la version et le dossier avant et après. Le kit est installé.
- Un paquet que le jeu liste et n'a pas est installé comme le jeu le liste, même si c'est celui qu'on ajoute. Pour un tag, npm peut prendre une autre version : celle de son fichier de verrouillage, ou une qui va avec le kit. yarn n'installe pas les `peerDependencies`, pnpm non plus avec `autoInstallPeers: false` : la commande ajoute aussi un tel paquet aux `devDependencies`, dans le même intervalle. Avec npm et bun, elle le fait pour un paquet que les `peerDependenciesMeta` du jeu marquent `optional` : ils ne les installent pas. npm écrit l'intervalle de la version qu'il installe. Avec yarn et tous les pnpm, un plugin que seules les `peerDependencies` listent y va aussi quand sa version doit changer. Dans un workspace, quand seule la racine le liste, il va dans les `devDependencies` de la racine : un kit que la racine installe ne voit pas un paquet du jeu. Pour un jeu qui a son propre fichier de verrouillage, il va dans le jeu. Un kit que seul un dossier au-dessus installe ne l'y voit pas : la commande le dit, et installe aussi ce kit dans le jeu, dans la version du dossier au-dessus. `gwen add <kit>` le fait quand le jeu a déjà le plugin. Pour un kit qui vient d'un chemin ou d'une adresse, elle dit où l'écrire. npm fait un lien vers un dossier, et le kit ne voit alors pas le plugin : donner à npm le fichier que fait `npm pack`. npm, bun et yarn 1 n'ont besoin de rien de cela dans un jeu que les `workspaces` d'un `package.json` listent : ils installent à sa racine.
- **Les paquets optionnels d'un kit** : la commande demande lesquels ajouter, tous cochés. Quand l'un d'eux apporte un kit, elle demande ensuite pour les paquets optionnels de ce kit. `--yes` les prend tous. `--without camera,sound` prend tous les autres, même avec `--yes` : le donner une seule fois, avec les noms. Pour un emplacement laissé de côté, la config contient `false` : `platformer({ modules: { camera: false } })`. `my-kit.camera` est l'emplacement `camera` d'un kit que l'emplacement `my-kit` apporte.
- Hors terminal, pour un kit qui a des emplacements optionnels, sans `--yes` ni `--without`, la commande s'arrête avec le code de sortie 1. Elle montre les emplacements et la commande à taper. Le kit et les paquets dont il a toujours besoin sont installés, et la config ne change pas. Elle s'arrête aussi quand la config a une erreur et qu'un paquet optionnel manque, car elle ne peut pas lire les emplacements.
- Quand la config a déjà le kit, la commande ne demande que les emplacements dont le paquet manque, et ne change pas son appel. Pour un emplacement laissé de côté, elle s'arrête avec le code de sortie 1 et montre les options à écrire dans cet appel. La relancer ensuite : elle peut demander d'autres emplacements. Pour un module qu'un autre kit apporte, `--without` s'arrête aussi, et montre les options à écrire dans l'appel de ce kit. Un emplacement que la config éteint déjà est accepté. Quand le jeu ne se charge pas à la fin, la commande dit pourquoi.
- Un paquet optionnel qu'aucun emplacement du kit ne nomme n'est pas installé. La commande montre la ligne qui l'ajoute.
- `gwen.config.ts` est écrit en dernier. Si une installation échoue, la config ne change pas, et la commande dit ce qui est installé. Rien n'est retiré.
- Quand la commande ne peut pas écrire dans la config, par exemple si `modules` n'est pas une liste dans le texte, ou si le code utilise le module à un autre endroit ou l'enlève de la liste, elle s'arrête avec le code de sortie 1 et montre les lignes à écrire soi-même. C'est pareil quand la config ne se charge pas avec le module, par exemple pour un kit qui a besoin d'options : la config retrouve son ancien texte. Si l'ancien texte ne peut pas être remis, la commande le dit, et montre les lignes à enlever. Les paquets sont installés.
- Les paquets dont ces paquets ont besoin sont installés aussi. Si deux d'entre eux demandent des versions qui ne vont pas ensemble, la commande s'arrête.
- **Dans le dépôt du kit lui-même**, pour un jeu sans `package.json` à lui, `gwen add <kit>` prend le kit de ce dépôt, comme un import. Elle n'installe pas le kit, seulement les paquets optionnels choisis. Installer d'abord les paquets dont le kit a toujours besoin : la commande ne les ajoute pas. Elle ne vérifie pas les versions de ce dont le kit a besoin, paquets optionnels compris. Si un autre kit de la config apporte celui-ci, le jeu doit le lister, et la commande l'installe.
- Une deuxième exécution n'installe rien deux fois. Un module que le jeu liste et possède n'est pas mis à jour : utiliser le gestionnaire de paquets pour cela. Donner le nom seul : `gwen add <kit>@1.0.0` s'arrête.

## Un plugin déjà apporté par un kit

Quand un kit du jeu apporte déjà le plugin, `gwen add` ne change pas `gwen.config.ts` : une deuxième entrée est inutile. La commande montre où écrire les options du plugin, dans l'appel du kit :

```
$ gwen add @gwenjs/input
@gwenjs/input is already in the game, brought by @me/platformer. The config is unchanged.
To set its options, write them in gwen.config.ts. Keep the options that are already there.

  platformer({ modules: { input: { /* options */ } } })
```

- Si deux kits apportent le plugin, il y a une ligne pour chacun. Écrire chaque option dans un seul des deux.
- Si un module de `src/modules` l'apporte, la commande nomme ce module et ne montre pas de ligne : écrire les options dans son fichier.
- Si la commande ne trouve pas l'appel du kit dans le texte, par exemple avec `...kits`, la ligne est `{ modules: … }  // for @me/platformer` : la mettre dans les options de ce kit.
- Quand le jeu se charge, le paquet n'est installé que si rien ne le liste, dans la version que le kit utilise : une autre serait une deuxième copie. Si la commande ne trouve pas cette version, elle le dit et n'installe rien. pnpm écrit cette version exacte dans le `package.json` : la changer quand une mise à jour du kit en demande une autre.
- Si le build refuse le jeu parce que le plugin manque à un kit, la commande l'installe d'abord, avec ce dont il a besoin lui-même : dans la version que le jeu liste, sinon celle que le kit utilise, sinon dans l'intervalle du kit. La config ne change pas si un kit de la config apporte le plugin. Si le jeu ne se charge toujours pas ensuite, la commande s'arrête, dit pourquoi et laisse la config telle quelle. Si le plugin est là dans une version que le kit refuse, la commande demande avant de changer cette version, ou accepte `--yes`.
- Pour le savoir, la commande exécute le `setup` de chaque module, comme un build. Pour toute autre erreur de la config, la commande l'affiche, et écrit le plugin dans la config comme d'habitude, sauf un kit dont les paquets optionnels ne sont pas là.

## Notes

- Un paquet est listé quand le `package.json` du jeu l'a dans un champ de dépendances, `peerDependencies` compris, ou quand un `package.json` au-dessus l'a, jusqu'à la racine du workspace.
- Le gestionnaire de paquets est celui du fichier de verrouillage le plus proche (npm / pnpm / yarn / bun), du dossier du jeu à la racine de son workspace, ou de son dépôt git. Quand ce fichier est au-dessus du jeu, la commande le nomme. Sans ce fichier, c'est npm. Dans un workspace pnpm, un ancien `gwen add` utilisait npm et laissait un `package-lock.json` dans le jeu : le supprimer, sinon la commande garde npm. Quand le jeu est lui-même la racine d'un workspace, pnpm et yarn 1 n'y ajoutent un paquet qu'avec une option : la commande la donne (`-w`, `-W`).
- C'est pareil pour un jeu dans un dossier que le workspace ne liste pas. pnpm ajoute alors le jeu au fichier de verrouillage du workspace, et un yarn récent refuse le jeu. Pour garder le jeu à part, lui donner son propre fichier de verrouillage : lancer une fois l'installation du gestionnaire voulu, dans le dossier du jeu. Deux cas demandent d'abord un fichier vide à cet endroit : `pnpm-workspace.yaml` pour pnpm dans un workspace pnpm, `yarn.lock` pour un yarn récent.
- Le module est enregistré dans `gwen.config.ts` automatiquement, comme une valeur importée : `gwen add @gwenjs/physics2d` ajoute `import physics2d from '@gwenjs/physics2d/module'` et place `physics2d()` en tête du tableau `modules`. Les entrées déjà présentes restent telles quelles. Les options du module sont l'argument de l'appel : `physics2d({ gravity: 0 })`.
- Exécuter `gwen prepare` après l'ajout d'un module pour régénérer les types `.gwen/`.
