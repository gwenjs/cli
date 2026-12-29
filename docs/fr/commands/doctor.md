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
| Binaire WASM              | Chaque fichier WASM que le `@gwenjs/core` installé exporte est présent |
| Exigences du contrat      | Les modules du jeu s'installent, et chaque service obligatoire demandé par l'un d'eux a un fournisseur parmi eux |

## Exemple de sortie

```
✓ Node.js version: v22.0.0
✓ gwen.config.ts exists: /my-game/gwen.config.ts
✓ gwen.config.ts parses: /my-game/gwen.config.ts
✓ WASM binary: ./wasm/light/gwen_core_bg.wasm, ./wasm/physics2d/gwen_core_bg.wasm, ./wasm/physics3d/gwen_core_bg.wasm
✓ contract requirements satisfied: 2 module(s) checked

All checks passed ✓
```

## Notes

- Se termine avec le code 1 si une vérification échoue.
- Si `gwen.config.ts` est introuvable, exécuter `gwen init` pour créer un nouveau projet.
- La vérification des exigences regarde tous les modules du jeu, y compris ceux qu'un kit apporte : un plugin d'un kit n'est jamais signalé comme manquant. Elle lance le `setup` de chaque module, comme un build, et donne l'erreur quand les modules ne s'installent pas.
- Quand `gwen.config.ts` est absent ou ne se charge pas, les exigences ne sont pas vérifiées. Les autres vérifications répondent quand même.
- La vérification des exigences lit le registre des modules (cache, réseau, puis la copie embarquée). Un module absent du registre est ignoré. Un service obligatoire qu'aucune entrée du registre ne fournit n'est pas signalé.
- Quand la vérification échoue, chaque ligne nomme le module, le service et les modules du registre qui le fournissent. Lancer `gwen add <package>` pour en ajouter un.
- La vérification WASM demande au `@gwenjs/core` installé dans le dossier du projet où sont ses fichiers WASM (son `exports`), pas à la copie du CLI. Un fichier manquant est nommé dans le message.
- Si un fichier WASM est absent, relancer l'installation du gestionnaire de paquets (`npm install` / `pnpm install`).
