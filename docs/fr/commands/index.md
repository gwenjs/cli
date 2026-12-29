# Commandes

Référence complète de toutes les commandes du CLI `gwen`.

## Installation

Installez le CLI globalement pour utiliser la commande `gwen` partout :

::: code-group

```bash [npm]
npm install -g @gwenjs/cli
```

```bash [pnpm]
pnpm add -g @gwenjs/cli
```

```bash [yarn]
yarn global add @gwenjs/cli
```

:::

Ou utilisez-le directement sans installation :

::: code-group

```bash [npx]
npx @gwenjs/cli <commande>
```

```bash [pnpm dlx]
pnpm dlx @gwenjs/cli <commande>
```

```bash [yarn dlx]
yarn dlx @gwenjs/cli <commande>
```

:::

## Options globales

Disponibles sur chaque commande :

| Option      | Alias | Type    | Description                                          |
| ----------- | ----- | ------- | ---------------------------------------------------- |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés                          |
| `--debug`   |       | boolean | Afficher les informations de débogage (très verbeux) |

## Toutes les commandes

| Commande                      | Description                                     |
| ----------------------------- | ----------------------------------------------- |
| [`gwen init`](./init)         | Créer un nouveau projet de jeu GWEN             |
| [`gwen dev`](./dev)           | Démarrer le serveur de développement            |
| [`gwen build`](./build)       | Compiler le projet pour la production           |
| [`gwen prepare`](./prepare)   | Générer le dossier `.gwen/` (tsconfig + types)  |
| [`gwen preview`](./preview)   | Prévisualiser le build de production en local   |
| [`gwen add`](./add)           | Installer et enregistrer un module GWEN         |
| [`gwen eject`](./eject)       | Copier un acteur d'un kit dans le jeu           |
| [`gwen scaffold`](./scaffold) | Générer des artefacts (plugin, module, package) |
| [`gwen lint`](./lint)         | Analyser le code source avec oxlint             |
| [`gwen format`](./format)     | Formater le code source avec oxfmt              |
| [`gwen info`](./info)         | Afficher les modules, puis le reste de la configuration |
| [`gwen doctor`](./doctor)     | Vérifier la santé du projet                     |
