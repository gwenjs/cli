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

| Option      | Type   | Description                                                             |
| ----------- | ------ | ----------------------------------------------------------------------- |
| `--modules` | string | Liste de modules optionnels séparés par des virgules                    |
| `--preset`  | string | Preset du registre dont les modules sont installés (défaut : `default`) |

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
