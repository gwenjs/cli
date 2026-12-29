# gwen info

Afficher ce que le jeu contient vraiment : ses modules, en arbre avec leurs options finales, puis le reste de la configuration.

## Utilisation

```bash
gwen info [options]
```

## Options

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--json`    |       | boolean | Afficher le même contenu en JSON      |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés           |
| `--debug`   |       | boolean | Afficher les informations de débogage |

## Exemple de sortie

Exemple raccourci : la commande affiche toutes les options.

```
/my-game/gwen.config.ts

Modules
├─ @gwenjs/input
│       players: 2
└─ @me/platformer
   │    gravity: 900
   └─ @gwenjs/physics2d
           gravity.x: 0
           gravity.y: 900

Config
  engine.maxEntities: 10000
  engine.variant: "physics2d"
```

Un module apporté par un autre est placé sous lui. Les options sont les options finales : les valeurs du jeu, par-dessus celles du kit, par-dessus les valeurs par défaut du module.

## JSON

`--json` affiche un objet avec trois clés :

| Clé          | Contenu                                                                                |
| ------------ | -------------------------------------------------------------------------------------- |
| `configFile` | Chemin de la configuration                                                             |
| `modules`    | Une liste de `{ name, broughtBy?, options }`. Un module vient après ceux qu'il apporte |
| `config`     | Le reste de la configuration                                                           |

```bash
gwen info --json | jq '.config.engine'
gwen info --json | jq '.modules[] | select(.broughtBy == "@me/platformer") | .name'
```

## Notes

- Un module listé par le jeu est en haut de l'arbre, même quand un kit l'apporte aussi. Un module apporté par deux kits est sous le premier.
- La commande lance le `setup` de chaque module, comme un build.
- Ce qu'un module change dans la configuration de Vite depuis son `setup` n'est pas affiché.
- Ce que JSON ne sait pas dire devient un texte court : `"[function]"`, `"[Map]"` pour un objet d'une classe, `"[getter]"`, ou `"[circular]"` pour un objet qui se contient lui-même et qui est déjà écrit.
- Se termine avec le code 2 si `gwen.config.ts` est introuvable ou n'est pas valide. Le message donne la raison.
- Les logs vont sur stderr, comme ce qu'un module affiche. Un programme lancé par un module peut encore écrire sur stdout.
