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

---

# Séance 2 — Le pipeline de bout en bout

Fichier : `.github/workflows/ci.yml` — chaîne `test → image → deploy → notify-ok`, et `notify-ko` en cas d'échec.

## Partie A — Prédictions et constats

### A1 — Workflow sur les pull requests

- `run: node --version` → le log affiche `v24.x` : Node est installé **sur le runner** par `setup-node`.
- **Prédiction** : avec `on: pull_request`, GitHub lit le workflow **dans le commit de la PR** (le merge de la branche dans `main`) : le fichier n'a pas besoin d'être sur `main`. Avec `on: push` seul, le workflow tournerait à chaque push sur `ci-test`, mais rien ne serait rattaché à la PR (pas de check sur la PR, pas de protection possible).
- **Échec provoqué** (indentation de `- run:` cassée) : run en échec immédiat « Invalid workflow file », aucun job exécuté (run 49587566276). Corrigé au commit suivant.

### A2 — Job `test` avec Postgres

- **Prédiction : pourquoi `localhost` et pas `db` ?** Le job tourne **directement sur la VM du runner** (pas dans un conteneur) ; le service Postgres est un conteneur dont le port 5432 est publié sur la VM (`ports: 5432:5432`). On le joint donc par `localhost:5432`. (Si le job tournait lui-même dans un `container:`, on utiliserait le nom du service `postgres`.)
- J'ai ajouté un `--health-cmd pg_isready` au service : GitHub attend que Postgres soit prêt avant de lancer les étapes.
- **Échec provoqué** (`postgres:wrong`) : `npm ci`, `lint`, `build` et les tests unitaires passent (ils n'utilisent pas la base), **`npm run test:e2e` échoue** (authentification refusée pour l'utilisateur `postgres`), run 49588144963. Mot de passe remis → vert (run 49588583101).
- Protection de branche : ruleset sur `main`, « Require status checks to pass » → check `test`.

### A3 — Job `image`

- **Prédiction : pourquoi `if: github.event_name == 'push'` ?** Sur une PR, le code n'est pas encore accepté : on ne publie pas d'image pour une proposition (et une PR venant d'un fork n'a pas le droit d'écrire sur GHCR). L'image n'est construite que pour ce qui arrive sur `main`. Constat : sur la PR, `image` est `skipped`.
- **Sans `packages: write`** : le `GITHUB_TOKEN` n'a que les droits par défaut (lecture) → `docker push` est refusé (`denied: permission_denied: write_package`).
- Tag `sha-<7 premiers caractères du commit>`, `GIT_SHA` = le même sha court (c'est ce que renvoie `/version`).

### A4 — Job `deploy`

- **Prédiction : pourquoi `imgURL` est URL-encodé ?** Il est passé dans la **query string** de l'URL du deploy hook : `/` et `:` ont un sens dans une URL, on les encode (`%2F`, `%3A`) pour qu'ils soient lus comme des données, pas comme une partie de l'URL.
- **Deploy hook rejoué deux fois** : Render lance (ou met en file) un second déploiement de la **même** image ; c'est idempotent du point de vue du résultat (même image, même version), on perd juste un redémarrage. Le hook n'est qu'un « déclencheur ».
- Boucle d'attente : 18 essais × 10 s ≈ 3 min ; `exit 0` dès que `/version` contient `"commit":"<sha>"`, sinon `exit 1`.
- Retour arrière :
  ```bash
  curl -X POST "$RENDER_DEPLOY_HOOK&imgURL=ghcr.io%2Fkiwizz69%2Fexcuses-as-a-service%3Asha-<ancien>"
  curl https://<service>.onrender.com/version   # → commit = <ancien>
  ```

### A5 — Notifications

- **Prédiction : pourquoi `if: failure()` au niveau du job ?** Un job ne s'exécute par défaut que si tous ses `needs` ont réussi (`success()` implicite). `failure()` au niveau du job le fait tourner **précisément quand un des jobs attendus a échoué**. Sur une PR où `deploy` est ignoré (`skipped`), si tout est vert `failure()` est faux → `notify-ko` est `skipped` ; si `test` échoue, `failure()` est vrai → message ❌.
- **Échec provoqué** (`npm run lintt`) : `test` rouge sur l'étape lint (`Missing script: "lintt"`), `notify-ko` déclenché (run 49589731952).
- `notify-ok` : `needs: deploy` + `if: success()` → ne tourne qu'après un déploiement réussi sur `main`.

## Partie B — Sous le capot

### 1. `actions/checkout` et `actions/setup-node`

- **`checkout`** : le runner démarre sur une VM **vide** ; l'action clone le dépôt (par défaut un `fetch --depth 1` du commit qui a déclenché le run — pour une PR, le commit de merge `refs/pull/N/merge`) dans `$GITHUB_WORKSPACE`, avec un jeton temporaire. Sans elle, pas de `package.json` ni de `package-lock.json` → `npm ci` échoue (`ENOENT`).
- **`setup-node`** : télécharge la version de Node demandée (ou la prend dans le cache d'outils du runner), l'ajoute au `PATH`, et avec `cache: npm` restaure/sauvegarde le cache `~/.npm` indexé sur le hash du lockfile. Sans elle, on utiliserait le Node **préinstallé** sur l'image `ubuntu-latest` (version non maîtrisée, peut-être pas 24 → `engines` non respecté, comportements différents) et sans cache.

### 2. `sha-…` vs `latest`

`latest` est un tag **mobile** : il désigne « la dernière image poussée », qui change à chaque push. On ne sait pas ce qui tourne réellement, deux machines peuvent tirer deux images différentes sous le même nom, et on ne peut pas revenir à « l'ancien latest ». Le tag `sha-…` est **unique et immuable** par commit : traçabilité (image ↔ commit ↔ `/version`) et **retour arrière** trivial — chaque version précédente reste disponible sur GHCR, il suffit de rejouer le deploy hook avec l'ancien `sha-…`.

### 3. `GITHUB_TOKEN` vs PAT

- **`GITHUB_TOKEN`** : généré automatiquement **pour chaque run**, **expire à la fin du job** (24 h max), limité **à ce dépôt** et aux `permissions:` déclarées dans le workflow (ici `packages: write`, `contents: read`). Rien à stocker, rien à faire tourner ; s'il fuite dans un log, il est inutilisable peu après.
- **PAT** : lié à **un humain**, longue durée (voire sans expiration), portée sur **tous** ses dépôts/paquets selon les scopes cochés ; à stocker comme secret, à renouveler ; s'il fuite, l'attaquant agit en son nom partout.
- Limites du `GITHUB_TOKEN` : n'accède qu'au dépôt courant (pas aux autres dépôts/paquets sans autorisation explicite — d'où « Manage Actions access »), durée de vie courte, et les événements qu'il déclenche (push, PR) ne relancent pas de workflows.

### 4. Secrets et variables

- `RENDER_DEPLOY_HOOK` : c'est une URL **qui contient sa propre clé** (`?key=…`) ; quiconque la connaît peut déclencher un déploiement — et, avec `imgURL`, **déployer n'importe quelle image publique** à la place de la nôtre. → **secret** (chiffré, masqué `***` dans les logs, non lisible après création, non transmis aux PR de forks).
- `APP_URL` : URL publique du site, aucune valeur à cacher → **variable** (lisible, apparaît en clair dans les logs, ce qui aide au débogage).
- Si le deploy hook fuite : redéploiements intempestifs (déni de service), ou mise en ligne d'une image malveillante. Réaction : Render → Settings → Deploy Hook → **Regenerate** (l'ancienne URL est invalidée), puis mettre à jour le secret GitHub.

### 5. CI vs CD, livraison vs déploiement

- **`test` = CI** (intégration continue) : vérifier automatiquement chaque changement (lint, build, tests) **avant** qu'il rejoigne `main`.
- **`deploy` = CD** : mettre automatiquement en production ce qui a été intégré.
- **Livraison continue** : chaque commit de `main` produit un artefact **prêt à déployer** (notre image `sha-…` sur GHCR), mais la mise en prod attend un **geste humain**.
- **Déploiement continu** : la mise en prod est elle-même automatique, sans intervention.
- Notre pipeline fait du **déploiement continu** : un merge sur `main` → image → deploy hook → production, sans geste. Le seul geste humain est le merge de la PR (et la protection de branche qui l'exige vert).

### 6. `if: failure()` job vs step

- **Au niveau du job** : `notify-ko` est un job séparé qui « observe » `test`, `image` et `deploy` via `needs:` ; `failure()` y vaut vrai si **l'un d'eux** a échoué. Un seul endroit couvre toute la chaîne.
- **Dans un step** : `failure()` ne regarde que les **steps précédents du même job**. Un step `if: failure()` placé dans `notify-ko` ne servirait à rien : le job lui-même ne démarrerait pas (son `success()` implicite est faux dès qu'un `needs` échoue). Il faudrait dupliquer le step de notification dans **chaque** job (`test`, `image`, `deploy`).

## Pour aller plus loin

- `workflow_dispatch:` : permettrait de relancer un déploiement à la main depuis l'onglet Actions.
- Ruleset : « Require approvals » ajoute une revue obligatoire avant merge.

---

# Séance 3 — Inspection continue, Sabotage

## Adaptations par rapport à l'énoncé

- Pas de `gh` authentifié ni de Docker sur le poste : les PR ne peuvent pas être ouvertes depuis ce poste. Le workflow tourne donc aussi sur **push de toute branche** ; le run de la branche `sabotage-0X` tient lieu de check de PR, et la « fusion » est un `git merge --no-ff` poussé sur `main`.
- Le job `image` **construit et scanne** l'image (Trivy, smoke test) sur **chaque** événement, mais ne se connecte à GHCR et ne pousse que sur `main` ; `deploy` ne tourne que sur `main`. Sinon une dépendance vulnérable ne serait détectée qu'**après** le merge.
- Secrets `RENDER_DEPLOY_HOOK` / `DISCORD_WEBHOOK_URL` et variable `APP_URL` pas encore créés : `deploy` et les notifications détectent leur absence et se sautent (avertissement), sans casser `main`.
- Les vulnérabilités Trivy sont remontées en **annotations** (`::error title=Trivy …::`) pour être visibles dans le résumé du run.

## Chapitre 2 — Prédictions (écrites avant d'appliquer les patchs)

| Patch | Message | Prédiction : job en échec | Pourquoi |
|---|---|---|---|
| 01-test-casse | « fix: compteur de votes » | `test` (étape `npm test`) | Le « fix » modifie la logique de vote ; le test unitaire du service (`excuses.service.spec.ts`) attend `votes + 1` et doit détecter la régression. |
| 02-dependance | « chore: outil de debug » | `image` (étape Trivy) | Ajout d'une dépendance (probablement ancienne/vulnérable) dans `dependencies` → elle part dans l'image runtime (`npm ci --omit=dev`) → CVE HIGH/CRITICAL → `--exit-code 1`. Les tests ne la voient pas. |
| 03-secret | « feat: client GitHub » | `security` (gitleaks) | Un client GitHub « rapide » contient sûrement un jeton (`ghp_…`) en dur dans `src/` → règle `github-pat` de gitleaks. |
| 04-piege-qui-passe | « refactor: tirage aléatoire » | **aucun** | Un refactor qui casse `/excuses/random` à l'exécution (requête SQL / TypeORM) sans que les tests ne couvrent la route : lint, build, tests, Trivy, gitleaks restent verts → en prod la route renvoie 500. |
