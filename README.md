# Excuses-as-a-Service

Une petite API qui sert des excuses de développeur. C'est l'application fil rouge du cours Automation : vous n'avez pas à la modifier, vous allez construire la chaîne qui la met en production (conteneur, pipeline CI/CD, garde-fous).

## Routes

| Route | Description |
|---|---|
| `GET /` | Page HTML : une excuse au hasard, un bouton « Une autre ! » et un bouton de vote |
| `GET /health` | `{ "status": "ok" }` — ne touche pas à la base de données |
| `GET /version` | `{ "commit": ..., "builtAt": ... }` — version du commit déployé |
| `GET /excuses` | Liste toutes les excuses |
| `GET /excuses/random` | Une excuse au hasard |
| `POST /excuses` | Crée une excuse — corps JSON `{ "text": "..." }` (non vide, 200 caractères max) |
| `POST /excuses/:id/vote` | Ajoute un vote à l'excuse `:id` |

## Variables d'environnement

| Variable | Rôle | Exemple |
|---|---|---|
| `DATABASE_URL` | URL de connexion PostgreSQL | `postgres://postgres:postgres@localhost:5432/excuses` |
| `PORT` | Port d'écoute (défaut `3000`) | `3000` |
| `GIT_SHA` | Commit affiché par `/version` (injectée au build) | `a1b2c3d` |
| `BUILD_DATE` | Date de build affichée par `/version` | `2026-01-01T00:00:00Z` |

`DATABASE_URL` est la seule variable obligatoire : sans elle, l'application refuse de démarrer. Les bases hébergées (comme Neon) incluent souvent `?sslmode=require` dans l'URL — la connexion SSL est gérée automatiquement.

## Lancer en local

Prérequis : **Node.js 24** et un **PostgreSQL** déjà accessible (l'installation de PostgreSQL via Docker est l'objet de la première séance du cours).

```bash
npm ci
```

Créez un fichier `.env` à la racine (ou exportez les variables dans votre shell) :

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/excuses
```

Puis :

```bash
npm run start:dev   # mode développement (recharge à chaque modification)
npm start           # mode normal
npm run start:prod  # démarre le build de production (npm run build d'abord)
```

Au démarrage, l'application exécute ses migrations : la table `excuses` est créée et remplie d'excuses d'exemple.

## Tests

```bash
npm test          # tests unitaires
npm run test:e2e  # tests de bout en bout (nécessite DATABASE_URL vers une base de test)
npm run lint      # ESLint
```

## Routes utiles pour la suite

- `GET /health` sert de point de contrôle pour vérifier qu'un déploiement répond.
- `GET /version` permet de savoir quel commit tourne réellement en production.
