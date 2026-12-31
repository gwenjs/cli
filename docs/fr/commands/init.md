# gwen init

Créer un nouveau projet de jeu GWEN dans un nouveau répertoire. Génère une structure de projet complète avec TypeScript, Vite, des composants ECS, des systèmes et une scène de démonstration jouable.

## Utilisation

```bash
gwen init [nom] [options]
```

## Arguments

| Argument | Description                                     |
| -------- | ----------------------------------------------- |
| `nom`    | Nom du répertoire du projet (demandé si absent) |

## Options

| Option      | Type   | Description                                                                          |
| ----------- | ------ | ------------------------------------------------------------------------------------ |
| `--modules` | string | Liste de modules optionnels séparés par des virgules                                 |
| `--preset`  | string | Preset du registre : ses modules, ou son [template](#templates) (défaut : `default`) |

Sans terminal (un job de CI, un script), rien n'est demandé, et les réponses envoyées par un pipe ne sont pas lues : s'il manque `nom` ou `--modules`, la commande n'écrit rien, sort avec le code 4 et nomme ce qui manque. `--modules ""` n'ajoute aucun module. Un preset qui est un [template](#templates) n'a pas besoin de `--modules`.

## Options globales

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés           |
| `--debug`   |       | boolean | Afficher les informations de débogage |

## Fichiers générés

La commande `gwen init my-game` crée :

```
my-game/
├── package.json
├── tsconfig.json
├── oxlint.json
├── .oxfmtrc.json
├── gwen.config.ts
├── README.md
└── src/
    ├── components/
    │   └── Game.ts
    ├── actors/
    │   ├── Player.ts
    │   └── Asteroid.ts
    ├── prefabs/
    │   ├── Player.ts
    │   ├── Asteroid.ts
    │   └── Bullet.ts
    ├── systems/
    │   ├── Movement.ts
    │   ├── Input.ts         # seulement si un module fournit `input`
    │   ├── Collision.ts
    │   ├── Spawn.ts
    │   └── Render.ts
    └── scenes/
        ├── MenuScene.ts
        ├── GameScene.ts
        └── PauseScene.ts    # seulement si un module fournit `input`
```

Le jeu garde une seule position par entité : le composant `Position`. Le `init` du prefab l'écrit depuis les props du spawn, les systèmes la déplacent et `Render.ts` dessine à partir d'elle.

`package.json` et `README.md` nomment les versions de Node qu'il faut au CLI : voir [`gwen doctor`](./doctor). Avec une autre version, un gestionnaire de paquets peut afficher un avertissement, ne rien dire, ou s'arrêter. Yarn 1 s'arrête, à l'installation et à chaque script.

## Exemples

```bash
# Interactif : demande le nom du projet
gwen init

# Créer le projet dans "my-game/"
gwen init my-game

# Avec des modules additionnels
gwen init my-game --modules @gwenjs/physics2d,@gwenjs/audio
```

## Modules optionnels

Lors de l'exécution de `gwen init`, vous pouvez sélectionner des modules optionnels à inclure dans votre projet. La liste est récupérée en direct depuis le registre de modules GWEN et peut évoluer au fil du temps.

Utilisez `--modules` pour ignorer le prompt interactif et passer une liste séparée par des virgules :

```bash
gwen init my-game --modules @gwenjs/physics2d,@gwenjs/audio
```

## Dans un workspace

Quand le dossier au-dessus du nouveau jeu est dans un workspace avec un fichier de verrouillage, les dernières lignes de la commande nomment ce fichier. Si le workspace ne liste pas encore le jeu, l'y ajouter avant l'installation, par son chemin depuis la racine du workspace : `games/my-game`, ou `games/*`. Pour un jeu qui n'est pas listé, `pnpm install` n'installe rien, un yarn récent refuse, et npm, yarn 1 et bun installent dans le jeu seulement.

Pour garder le jeu à part, lancer une fois l'installation dans son dossier, avec le gestionnaire de paquets voulu. Deux cas demandent d'abord un fichier vide à cet endroit : `pnpm-workspace.yaml` pour pnpm dans un workspace pnpm, `yarn.lock` pour un yarn récent.

## Presets

Les modules de chaque nouveau projet ne sont pas écrits en dur dans la CLI : ils viennent d'un preset du registre de modules. `gwen init` installe les modules du preset `default`, chacun avec la plage de version que le registre lui donne. Un module sans plage dans le registre est écrit `^<version de GWEN>`.

Utilisez `--preset <nom>` pour choisir un autre preset. Un nom inconnu quitte avec le code 4 et liste les presets disponibles :

```bash
gwen init my-game --preset default
```

Si le registre n'a pas de preset `default`, `gwen init` avertit et n'installe aucun module de preset. Un module nommé à la fois par le preset et par `--modules` n'est installé qu'une fois.

`gwen.config.ts` importe chaque module depuis l'export `./module` de son paquet et l'appelle dans `modules`. Les options d'un module sont l'argument de son appel :

```ts
import { defineConfig } from "@gwenjs/app";
import input from "@gwenjs/input/module";
import physics2d from "@gwenjs/physics2d/module";

export default defineConfig({
  modules: [input(), physics2d({ gravity: 0 })],
});
```

::: info
Le jeu de départ se déplace et tire grâce au service `input`. Quand aucun module installé ne fournit `input`, `gwen init` omet `src/systems/Input.ts`, son entrée dans la scène et les contrôles du README : le jeu tourne alors sans contrôle du joueur.
:::

## Templates

Un preset peut nommer un **template** à la place du jeu de départ : un petit projet entier, rangé dans le paquet npm d'un kit. `gwen init` télécharge le paquet dans un dossier temporaire, copie son dossier `template/` dans votre projet, puis supprime le dossier temporaire. Dans `package.json`, il change le `name`, et ajoute les `engines` du CLI quand le template n'en a pas. Il ne demande pas quels modules vous voulez.

- `--modules` ajoute des modules au template : dans `gwen.config.ts`, et dans les dépendances quand le template ne les a pas. La config du template doit pour cela avoir un tableau `modules: []`.
- Le dossier du projet doit être absent ou vide. Sinon, `gwen init` s'arrête avec le code 4.
- Il faut `npm` et le réseau. Si le paquet ne peut pas être lu, `gwen init` le nomme, s'arrête avec le code 1 et n'écrit rien.

Pour faire un template, mettez un projet qui tourne dans `template/` à la racine de votre paquet, avec son `package.json` et son `gwen.config.ts`, et ajoutez `template` au champ `files` du paquet. Dans le registre, le preset nomme le paquet : `"template": { "npm": "@acme/my-kit", "version": "^0.1.0" }`.

::: warning Nommez `_gitignore` le `.gitignore` d'un template
npm et pnpm n'embarquent jamais un fichier nommé `.gitignore`, et ils laissent hors du paquet ce qu'il ignore. Mettez `template/_gitignore` dans votre paquet : `gwen init` l'écrit sous le nom `.gitignore` dans le projet. Un `_gitignore` dans un sous-dossier garde son nom. Un `.npmrc` n'est pas embarqué non plus, et un template ne peut pas en fournir.
:::
