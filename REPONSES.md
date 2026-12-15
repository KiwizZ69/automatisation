# REPONSES — Automation (Excuses-as-a-Service)

Dépôt : https://github.com/KiwizZ69/automatisation
Image : `ghcr.io/kiwizz69/excuses-as-a-service`

---

# Séance 1 — Containerize

## Partie A — Prédictions et constats

### A1 — `package.json` / `package-lock.json`

- **Scripts** (`package.json`) : `build` (`nest build` → `dist/`), `start`, `start:prod` (`node dist/main`), `lint`, `test`, `test:e2e`.
- **Dépendances** : `dependencies` (NestJS, TypeORM, `pg`… nécessaires à l'exécution) et `devDependencies` (CLI Nest, TypeScript, Jest, ESLint… nécessaires seulement pour construire/tester).
- **Prédiction : pourquoi `package-lock.json` ?** `package.json` donne des *plages* (`^12.0.1` = « 12.x.x au moins 12.0.1 »). Deux installations à une semaine d'écart peuvent récupérer des versions différentes. Le lockfile fige la version **exacte** (et l'intégrité/hash) de **chaque** dépendance, y compris les transitives : même arbre partout (poste, CI, image).

### A2 — Postgres en conteneur

```bash
docker network create excuses-net
docker run --rm -d --name db --network excuses-net \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=excuses \
  -p 5432:5432 \
  postgres:16-alpine
docker ps && docker logs db
docker run --rm --network excuses-net postgres:16-alpine \
  psql "postgres://postgres:postgres@db:5432/excuses" -c "select 1"
```

- **Prédiction** : sur un réseau Docker utilisateur (`excuses-net`), Docker fournit un **DNS interne** : le nom du conteneur `db` se résout en son IP sur ce réseau. Le second conteneur joint donc `db:5432` directement, sans passer par l'hôte : le `-p` (port publié) ne sert qu'à l'accès **depuis la machine hôte**.
- `select 1` répond une ligne `?column? = 1` (`(1 row)`).

### A3 — Dockerfile simple

Les deux lignes manquantes du squelette :

```dockerfile
RUN npm run build
CMD ["node", "dist/main"]
```

```bash
docker build -t excuses:local .
docker run --rm -d --name excuses --network excuses-net \
  -e DATABASE_URL="postgres://postgres:postgres@db:5432/excuses" \
  -p 3000:3000 excuses:local
curl localhost:3000/health          # {"status":"ok"}
curl localhost:3000/version         # {"commit":"local","builtAt":null}
curl localhost:3000/excuses/random  # {"id":…,"text":"…","votes":0}
```

- **Prédiction : `localhost` dans `DATABASE_URL` ?** Non : dans le conteneur, `localhost` désigne **le conteneur lui-même**, où aucun Postgres n'écoute → `ECONNREFUSED 127.0.0.1:5432`. Il faut `db`.
- **Test du cache** : modifier `README.md` puis rebuild → `COPY package*.json` et `RUN npm ci` restent `CACHED` (les fichiers copiés n'ont pas changé) ; seules les couches à partir de `COPY . .` sont rejouées. (Avec le `.dockerignore` final, `*.md` est même exclu du contexte : `COPY . .` reste aussi en cache.)

### A4 — Multi-étapes

- **Prédiction de taille** : image naïve ≈ 600-700 Mo (`node:24-alpine` ≈ 160 Mo + toutes les devDependencies + sources). Image multi-étapes ≈ 200-250 Mo : base alpine + deps de prod + `dist/` uniquement. (L'image poussée `fdbcb7d` pèse ≈ 64 Mo compressés sur GHCR.)
- **`npm ci --omit=dev`** : l'étape finale n'a besoin que de ce qui est **exécuté** ; TypeScript, Jest, ESLint, la CLI Nest n'y servent à rien. Moins de poids, et moins de surface d'attaque (moins de paquets = moins de CVE potentielles).
- `docker exec excuses whoami` → `node` grâce à `USER node` (utilisateur non-root fourni par l'image `node`).
- `.dockerignore` : voir le fichier ; on exclut ce que le build régénère (`node_modules`, `dist`, `coverage`), ce qui est sensible (`.env`), et ce qui ne sert pas à l'exécution (`.git`, `.github`, docs).

### A5 — Publication et mise en ligne

```bash
docker build \
  --build-arg GIT_SHA=$(git rev-parse --short HEAD) \
  --build-arg BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ) \
  -t excuses:sha .
echo "$GHCR_PAT" | docker login ghcr.io -u KiwizZ69 --password-stdin
docker tag excuses:sha ghcr.io/kiwizz69/excuses-as-a-service:$(git rev-parse --short HEAD)
docker push ghcr.io/kiwizz69/excuses-as-a-service:$(git rev-parse --short HEAD)
```

- **Prédiction : pourquoi `push` échoue avec une majuscule ?** Une référence d'image Docker n'accepte que des **minuscules** dans le nom du dépôt (`KiwizZ69` → `invalid reference format`). D'où `kiwizz69`.
- **Prédiction : pourquoi Render refuse une image privée ?** Render tire l'image **anonymement** (pas d'identifiants de registre configurés) ; un paquet GHCR naît **privé** → `unauthorized`. Il faut le passer en **public**.
- **Constat** : l'image `fdbcb7d` publiée lors de la séance a été construite **avant** la correction du `LABEL` (il contenait encore `<ton-user>/<ton-repo>`) et sans `GIT_SHA` (`/version` renvoie `commit: ""`). Le LABEL est maintenant corrigé ; le paquet doit être relié au dépôt (Package settings → Manage Actions access → Add Repository `automatisation`, rôle **Write**) pour que la CI de la S2 puisse y pousser.

## Partie B — Sous le capot

### 1. Couches et cache

| Instruction | Change… |
|---|---|
| `FROM node:24-alpine` | rarement (montée de version de Node) |
| `WORKDIR /app` | jamais |
| `COPY package*.json ./` | rarement (ajout/maj de dépendance) |
| `RUN npm ci` | rarement — dépend uniquement de la couche précédente |
| `COPY . .` | **à chaque commit** (le code change) |
| `RUN npm run build` | **à chaque commit** |
| `ARG/ENV GIT_SHA, BUILD_DATE` | **à chaque build** (d'où leur place en toute fin, après `COPY --from=build`) |

Docker réutilise une couche tant que l'instruction **et** tout ce qui la précède sont identiques. En copiant d'abord `package*.json` puis en faisant `npm ci`, l'installation (la partie lente) ne dépend que des manifestes : modifier `src/` invalide `COPY . .` et la suite, mais pas `npm ci`. Si l'on faisait `COPY . .` avant `npm ci`, chaque modification de code réinstallerait toutes les dépendances.

### 2. `.dockerignore`

Sans lui, `COPY . .` enverrait **tout le contexte** dans l'étape `build` :

- `node_modules` local (s'il existe, compilé pour Windows/macOS et non pour Alpine/musl) écraserait celui installé par `npm ci` → binaires natifs incompatibles, build non reproductible, contexte énorme ;
- `dist/` d'un ancien build local pourrait se mélanger au build ;
- **`.env`** (identifiants, `DATABASE_URL` de prod…) atterrirait dans une couche de l'image : quiconque peut `docker pull` l'image (paquet **public** !) peut le lire, même s'il est supprimé dans une couche suivante ;
- `.git` (tout l'historique, potentiellement des secrets passés), `coverage/`…

Dans notre multi-étapes, seule `dist/` est copiée dans l'image finale, ce qui limite les dégâts — mais l'étape `build` reste en cache local / sur la machine de build, et le contexte envoyé au daemon est plus lourd et plus lent.

### 3. Image vs conteneur

- **Image** : un modèle **immuable** en lecture seule (empilement de couches + métadonnées : `CMD`, `ENV`, `USER`, `LABEL`). Identifiée par un nom:tag / digest. C'est ce qu'on pousse sur GHCR.
- **Conteneur** : une **instance en cours d'exécution** d'une image = l'image + une couche inscriptible + un processus isolé (namespaces, cgroups) + sa config d'exécution (`-e`, `-p`, `--network`). On peut lancer N conteneurs d'une même image.
- Un conteneur arrêté **existe toujours** (visible avec `docker ps -a`), avec sa couche inscriptible, jusqu'à `docker rm`. Avec `--rm` (utilisé en séance), il est **supprimé automatiquement** à l'arrêt : ses données (hors volume) sont perdues — d'où une base Postgres « vierge » à chaque relance de `db`.

### 4. `npm ci` vs `npm install`

- `npm install` lit `package.json`, **résout** les plages de versions, peut **modifier** `package-lock.json`, et complète un `node_modules` existant.
- `npm ci` (clean install) installe **exactement** ce que dit `package-lock.json`, **échoue** si le lockfile et `package.json` divergent, supprime `node_modules` avant d'installer, et ne modifie jamais le lockfile. C'est déterministe et plus rapide → fait pour la CI et les images.
- Le lockfile garantit la **version exacte** et le **hash d'intégrité** de chaque paquet, y compris les dépendances **transitives** (qu'on ne liste pas dans `package.json`). `package.json` seul ne garantit qu'une plage pour les dépendances directes.

### 5. La taille

- **Push** : chaque couche modifiée doit être téléversée vers GHCR → plus long, plus de bande passante, quotas de stockage.
- **Pull par Render** : à chaque déploiement (et à chaque redémarrage sur une nouvelle machine), Render télécharge l'image → déploiement plus lent, réveil d'une instance gratuite plus lent, retour arrière plus lent.
- **Sécurité** : une grosse image contient plus de paquets (compilateurs, devDependencies) → plus de CVE à corriger, plus d'outils exploitables par un attaquant.
- Coûts de stockage / transfert, démarrage à froid, scalabilité (chaque nouvelle instance doit tirer l'image).

### 6. `localhost`

Sur ma machine, Postgres (via `-p 5432:5432`) écoute sur le `localhost` **de l'hôte** : une appli lancée sur l'hôte le trouve. Dans un conteneur, chaque conteneur a **son propre espace réseau** : `localhost` = le conteneur `excuses` lui-même, où rien n'écoute sur 5432 → `ECONNREFUSED`. Il faut utiliser le **nom du conteneur** Postgres sur le réseau Docker partagé : `postgres://postgres:<mdp>@db:5432/excuses` (DNS interne de `excuses-net`). En production, c'est l'hôte Neon (`…neon.tech/…?sslmode=require`).

## Pour aller plus loin

- `compose.yaml` : services `db` (avec healthcheck `pg_isready`) et `app` (`depends_on: condition: service_healthy`) sur `excuses-net` → `docker compose up --build`.
- En `root`, une faille dans l'appli (RCE dans une dépendance) donnerait les droits root **dans** le conteneur : modification des fichiers de l'image, installation d'outils, et un point de départ bien meilleur pour une évasion vers l'hôte. `USER node` applique le principe du moindre privilège.
- `:latest` vs `:<sha>` : `latest` est un tag **mobile** (il bouge à chaque push), `<sha>` est **immuable** et traçable jusqu'au commit.
