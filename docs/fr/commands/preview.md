# gwen preview

Prévisualiser le build de production en local. Exécuter `gwen build` au préalable.

## Utilisation

```bash
gwen preview [options]
```

## Options

| Option   | Alias | Type   | Défaut | Description                                      |
| -------- | ----- | ------ | ------ | ------------------------------------------------ |
| `--port` | `-p`  | string | `4173` | Port du serveur de prévisualisation (1024–65535) |

## Options globales

| Option      | Alias | Type    | Description                           |
| ----------- | ----- | ------- | ------------------------------------- |
| `--verbose` | `-v`  | boolean | Afficher les logs détaillés           |
| `--debug`   |       | boolean | Afficher les informations de débogage |

## Exemples

```bash
# Prévisualiser sur le port par défaut 4173
gwen preview

# Prévisualiser sur un port personnalisé
gwen preview --port 8080
gwen preview -p 8080
```

## Notes

- Le port doit être un entier entre 1024 et 65535. Un port invalide provoque une sortie avec le code 4.
- Quand le serveur répond, la commande écrit `Preview ready at <url>` sur stdout. Un script peut attendre ce texte, par exemple Playwright avec `wait: { stdout: /Preview ready at/ }`. Avec `vite: { preview: { strictPort: true } }`, un port déjà pris arrête la commande avec le code 1, et le texte n'est pas écrit.
- Exécuter `gwen build` avant `gwen preview` pour générer le dossier `dist/`.
- La prévisualisation lit `gwen.config.ts`, comme le build. Elle s'arrête avec une erreur si ce fichier manque ou n'est pas valide. `--port` l'emporte sur `vite.preview.port`. Sans les deux, le port est 4173. Avec `vite: { base: "/game/" }`, le jeu est à l'adresse `http://localhost:4173/game/`.
