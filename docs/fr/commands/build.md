# gwen build

Compiler le projet pour la production. Compile TypeScript, bundle les assets et inclut le support WASM.

## Utilisation

```bash
gwen build [options]
```

## Options

| Option      | Alias | Type    | Défaut    | Description                              |
| ----------- | ----- | ------- | --------- | ---------------------------------------- |
| `--mode`    |       | string  | `release` | Mode de build : `release` ou `debug`     |
| `--out-dir` | `-o`  | string  | `dist`    | Répertoire de sortie. Il passe avant la configuration |
| `--dry-run` |       | boolean | `false`   | Vérifier le build, sans écrire de page   |

## Options globales

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés           |
| `--debug`   |       | boolean | Afficher les informations de débogage |

## Exemples

```bash
# Build de production (défaut)
gwen build

# Build de débogage
gwen build --mode debug

# Répertoire de sortie personnalisé
gwen build --out-dir site

# Simulation sans écriture de page (utile en CI)
gwen build --dry-run --verbose
```

## Votre propre page

Un jeu n'a pas besoin d'`index.html` : GWEN fabrique sa page. Pour choisir un titre, une icône ou une police, écrire un `index.html` à la racine du jeu. Si `vite.root` est donné, l'écrire plutôt dans ce dossier. `gwen dev` montre cette page et `gwen build` la publie.

```html
<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Mon jeu</title>
    <link rel="icon" href="/src/assets/icon.svg" />
    <style>
      html,
      body {
        margin: 0;
        height: 100%;
      }
    </style>
  </head>
  <body></body>
</html>
```

- GWEN ajoute le script qui démarre le jeu : inutile de l'écrire.
- Garder la hauteur (`height`) : sans elle, la page n'a pas de place pour dessiner le jeu.
- Avec `vite.root`, une adresse qui commence par `/` part de ce dossier. Pour `web`, mettre l'icône dans `web/assets` et écrire `/assets/icon.svg`.
- GWEN n'écrit jamais dans ce fichier. Le supprimer pour revenir à la page de GWEN.

## Le dossier de sortie

`gwen build` écrit dans `dist`, ou dans le dossier de `vite.build.outDir`. `--out-dir` passe avant les deux. Un build n'efface jamais vos fichiers :

| Dossier | Ce que fait le build |
| --- | --- |
| `dist` | Le vide, puis écrit |
| Un autre dossier du jeu : absent, vide, ou venu d'un build passé | Le vide, puis écrit |
| Un autre dossier du jeu, avec d'autres fichiers | Refuse |
| Le jeu, un dossier qui le contient, `src`, `node_modules`, le dossier `public` | Refuse |
| Un dossier hors du jeu | Écrit, et ne le vide jamais : d'anciens fichiers d'un build passé peuvent y rester |

Un dossier vient d'un build passé quand il contient un `gwen-manifest.json`. Un lien compte comme le dossier où il mène. Chaque build écrit aussi ce fichier dans `dist`, quel que soit son dossier : le jeu le lit là.

## Un jeu dans un dossier d'un site

Par défaut, un jeu marche seulement à la racine d'un site, comme `https://mon-jeu.example/`. Sur un hébergeur qui le met dans un dossier, comme itch.io, la page reste blanche : ses liens partent de la racine. Donner à Vite une `base` relative :

```ts
// gwen.config.ts
import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  vite: { base: "./" },
});
```

Le même `dist` marche alors dans tous les dossiers. Pour itch.io, faire un zip de ce qui est **dans** `dist`, avec `index.html` à sa racine.

- Une image importée par un fichier de `src` marche dans tous les dossiers. Pour un fichier de `public`, écrire `import.meta.env.BASE_URL + "crate.png"` : `"/crate.png"` est à la racine du site, et n'est pas trouvé.
- L'adresse du dossier doit finir par `/`. La plupart des hébergeurs l'ajoutent. Sur un hébergeur qui montre la page à `/jeux/mon-jeu`, la page reste blanche.

Quand le dossier est connu, on peut l'écrire : `base: "/jeux/mon-jeu/"`. Le jeu marche alors dans ce dossier seulement.

## Notes

- `Core variant: physics2d` nomme le cœur du moteur du jeu : `light`, `physics2d` ou `physics3d`. Il vient des modules du jeu, ou de `engine.variant` quand aucun module n'en nomme un.
- `dist/assets/` contient le fichier WASM de ce cœur, et d'aucun autre.
- Rupture : les plugins du manifeste (`virtual:gwen-manifest`) ont un `name` et un `type`, et n'ont plus `wasmPath` ni `jsPath`. Ces deux champs nommaient des fichiers sous `./wasm/` que le build n'écrit pas.
- Les erreurs de build sont affichées sur stderr et le processus se termine avec le code 3.
- Le code est 0 seulement quand le build est arrivé à sa fin et a écrit la page du jeu. Avec `--dry-run`, il écrit `gwen-manifest.json` et aucune page. Voir [les codes d'une commande](./#codes-de-sortie).
- `--dry-run` est utile en CI : il vérifie la configuration et le dossier de sortie.
