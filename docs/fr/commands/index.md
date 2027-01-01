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

## Codes de sortie

Une commande se termine avec le code 0 seulement quand elle est arrivée à sa fin. Quand elle s'arrête avant, elle le dit et se termine avec le code 1. Si elle lit la configuration, cherchez dans `gwen.config.ts` et dans ses modules :

- un `await` qui ne finit jamais
- un appel à `process.exit()`
- deux modules qui attendent chacun, avec `await`, l'`import()` de l'autre

Une promesse refusée que rien n'attend arrête aussi une commande, avec le code 1. Si le jeu a son propre écouteur de ces erreurs sur `process`, la commande ne dit rien et Node fait comme d'habitude. Le message donne l'erreur et ses causes, avec le fichier et la ligne quand ils sont connus. `validate` et `features` d'un module n'attendent aucune promesse : attendez-la avec `await` dans `setup`, ou attrapez son erreur. Ajoutez `--debug` pour voir toute la trace.

Ctrl+C termine un serveur qui tourne (`gwen dev`, `gwen preview`) avec le code 0. Pendant que toute autre commande travaille, Ctrl+C la termine avec le code 130.

Ctrl+C ou Ctrl+D à une question termine aussi la commande avec le code 130, et rien de ce qui suit la question n'est fait. `gwen init` n'écrit alors aucun fichier. `gwen add` n'installe rien de plus, ne change pas la config, et dit ce qui est installé. Échap fait la même chose, sauf dans `gwen scaffold`.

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
