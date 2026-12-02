# gwen doctor

Exécuter une série de vérifications de santé du projet et afficher les résultats. Utile pour diagnostiquer les problèmes d'environnement ou de configuration.

## Utilisation

```bash
gwen doctor
```

## Vérifications effectuées

| Vérification              | Ce qui est contrôlé                                                |
| ------------------------- | ------------------------------------------------------------------ |
| Version Node.js           | Node.js ≥ 18 est installé                                          |
| `gwen.config.ts` existe   | Le fichier de configuration est présent dans le répertoire courant |
| `gwen.config.ts` se parse | La configuration peut être chargée sans erreur                     |
| Binaire WASM              | Le binaire WASM `@gwenjs/core` est présent dans `node_modules`     |
| Exigences du contrat      | Chaque service obligatoire d'un module du registre listé dans `gwen.config.ts` a un fournisseur parmi les modules configurés |

## Exemple de sortie

```
✓ Node.js version: v22.0.0
✓ gwen.config.ts exists: /my-game/gwen.config.ts
✓ gwen.config.ts parses: /my-game/gwen.config.ts
✓ WASM binary: /my-game/node_modules/@gwenjs/core/dist/gwen.wasm
✓ contract requirements satisfied: 2 module(s) checked

All checks passed ✓
```

## Notes

- Se termine avec le code 1 si une vérification échoue.
- Si `gwen.config.ts` est introuvable, exécuter `gwen init` pour créer un nouveau projet.
- La vérification des exigences lit le registre des modules (cache, réseau, puis la copie embarquée). Un module absent du registre est ignoré. Un service obligatoire qu'aucune entrée du registre ne fournit n'est pas signalé.
- Quand la vérification échoue, chaque ligne nomme le module, le service et les modules du registre qui le fournissent. Lancer `gwen add <package>` pour en ajouter un.
- Si le binaire WASM est absent, exécuter l'installation du gestionnaire de paquets (`npm install` / `pnpm install`).
