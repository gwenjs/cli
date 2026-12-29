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

| Option  | Type    | Défaut  | Description                                                                |
| ------- | ------- | ------- | -------------------------------------------------------------------------- |
| `--dev` | boolean | `false` | Installer comme `devDependency`                                            |
| `--yes` | boolean | `false` | Installer sans question l'unique fournisseur officiel d'un service manquant |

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

## Un plugin déjà apporté par un kit

Un kit est un module qui apporte d'autres modules. Quand un kit du jeu apporte déjà le plugin, `gwen add` ne change pas `gwen.config.ts` : une deuxième entrée est inutile. La commande montre où écrire les options du plugin, dans l'appel du kit :

```
$ gwen add @gwenjs/input
@gwenjs/input is already in the game, brought by @me/platformer. The config is unchanged.
To set its options, write them in gwen.config.ts. Keep the options that are already there.

  platformer({ modules: { input: { /* options */ } } })
```

- Si deux kits apportent le plugin, il y a une ligne pour chacun. Écrire chaque option dans un seul des deux.
- Si un module de `src/modules` l'apporte, la commande nomme ce module et ne montre pas de ligne : écrire les options dans son fichier.
- Si la commande ne trouve pas l'appel du kit dans le texte, par exemple avec `...kits`, la ligne est `{ modules: … }  // for @me/platformer` : la mettre dans les options de ce kit.
- Le paquet n'est installé que si le `package.json` du jeu ne le liste pas, dans la version que le kit utilise : une autre serait une deuxième copie. Si la commande ne trouve pas cette version, elle le dit et n'installe rien. pnpm écrit cette version exacte dans le `package.json` : la changer quand une mise à jour du kit en demande une autre.
- Pour le savoir, la commande exécute le `setup` de chaque module, comme un build. Si la config a une erreur, la commande l'affiche, et écrit le plugin dans la config comme d'habitude.

## Notes

- Le gestionnaire de paquets est détecté automatiquement (npm / pnpm / yarn / bun).
- Le module est enregistré dans `gwen.config.ts` automatiquement, comme une valeur importée : `gwen add @gwenjs/physics2d` ajoute `import physics2d from '@gwenjs/physics2d/module'` et place `physics2d()` en tête du tableau `modules`. Les entrées déjà présentes restent telles quelles. Les options du module sont l'argument de l'appel : `physics2d({ gravity: 0 })`.
- Exécuter `gwen prepare` après l'ajout d'un module pour régénérer les types `.gwen/`.
