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

- **Historique réécrit le 15/12/2026** (suppression d'une ligne de co-auteur dans un message de commit) : les SHA de commits ont changé. Les tags d'image cités (`sha-27d61dc`, `sha-39a0522`, `sha-d4b5d7f`…) et les numéros de runs correspondent aux commits **d'avant** la réécriture ; les images existent toujours sur GHCR et restent utilisables pour un retour arrière.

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

## Chapitre 1 — Constats

- **gitleaks** (`zricethezav/gitleaks:v8.30.1 dir /repo --redact`) : vert sur le dépôt propre.
- **Actions épinglées** : `docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550 # v4.8.0`, `docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0` (`load: true`, `tags: excuses:ci`), re-tag + `docker push` en fin de job.
- **Premier passage de Trivy (`aquasec/trivy:0.77.0`) : rouge sur `main` sans aucun sabotage** (run 49594393885) : CVE HIGH dans `tar 7.5.22`, cible « Node.js ». `tar` n'est **pas** une dépendance de l'application (absent de `package-lock.json`) : c'est le `tar` embarqué par **npm** dans l'image de base `node:24-alpine`. Correctif : l'étape finale du Dockerfile supprime npm/npx/corepack/yarn après `npm ci --omit=dev` (l'appli démarre avec `node dist/main`, npm est inutile au runtime). Pipeline vert ensuite (run 49596418983).

## Chapitre 2 — Constats des patchs 1 à 3

| Patch | Prédiction | Job rouge / étape | Ligne du log / annotation | Cause (fichier:ligne) | Prédiction juste ? |
|---|---|---|---|---|---|
| 01 « fix: compteur de votes » (run 49597764947) | `test` | `test` → `npm test` | Jest : `● ExcusesService › incrémente les votes de exactement 1` — `expect(received).toBe(expected) Expected: 3 Received: 4` | `src/excuses/excuses.service.ts:35` : `excuse.votes += 1` devenu `excuse.votes += 2` | ✅ |
| 02 « chore: outil de debug » (run 49598052939) | `image` (Trivy) | `image` → `Scan image (Trivy)` | `CVE-2021-44906 minimist 1.2.5 (corrigé en 1.2.6, 0.2.4) — Node.js` (prototype pollution, CRITICAL) | `package.json:33` : `"minimist": "1.2.5"` ajouté aux `dependencies` (version figée vulnérable, + `package-lock.json`) | ✅ — mais seulement parce que le build/scan tourne sur les branches (cf. adaptations) |
| 03 « feat: client GitHub » (run 49598620800) | `security` (gitleaks) | `security` → `Scan for secrets` | gitleaks : `Finding: export const GITHUB_TOKEN = 'REDACTED'` · `RuleID: github-pat` · `File: /repo/src/integrations/github.ts` · `Line: 3` · `leaks found: 1` | `src/integrations/github.ts:3` : jeton `ghp_…` en dur (le TODO du stagiaire dit même « externaliser ce token ») | ✅ |

Remarques :
- Les lignes Jest (patch 1) et gitleaks (patch 3) sont reconstituées à partir du diff et du format de sortie des outils : sans authentification, l'API ne donne que les annotations (statut des étapes, annotations Trivy et smoke test), pas les logs complets. À confirmer dans l'onglet Actions (runs cités).
- Patch 1 : lint, build et gitleaks verts ; le test unitaire échoue en premier — le test e2e de vote (`expect(body.votes).toBe(1)`) aurait échoué aussi mais n'est pas atteint.
- Patch 2 : `npm ci`, lint, build, tests verts : la dépendance n'est même pas utilisée dans le code. Seul un scanner de vulnérabilités la voit. Trivy la trouve parce qu'elle est dans `dependencies` → installée par `npm ci --omit=dev` dans l'image runtime.
- Patch 3 : même une fois la branche supprimée, le commit contenant le jeton reste accessible sur GitHub par son SHA. Pour un vrai jeton : **le révoquer immédiatement** (le retirer du code ne suffit pas), puis réécrire l'historique si nécessaire.

Les trois branches ont été supprimées sans merge ; `main` est resté vert.

## Chapitre 2 — Patch 4 « refactor: tirage aléatoire »

- **Prédiction** : aucun job rouge. **Constat** : run de la branche **vert** (run 49598909382), merge sur `main` **vert** (run 49599461941) → image `sha-d4b5d7f` publiée sur GHCR. ✅
- **Diff** : `src/excuses/excuses.service.ts:21` — `.orderBy('RANDOM()')` → `.orderBy('RAND()')`. `RAND()` est la fonction MySQL ; PostgreSQL ne connaît que `RANDOM()`.
- **En ligne** : le déploiement Render n'a pas pu être déclenché (secrets absents, job `deploy` sauté), donc la prod n'a jamais reçu cette image. Le symptôme a été reproduit par le smoke test (même image, même Postgres 16) :
  - `GET /health` → 200 `{"status":"ok"}` ; `GET /excuses` → 200 ;
  - **`GET /excuses/random` → HTTP 500** `{"statusCode":500,"message":"Internal server error"}` ;
  - log de l'app : `ERROR [ExceptionsHandler] QueryFailedError: function rand() does not exist`.
- **Retour arrière** (à rejouer quand le deploy hook existe) : dernière bonne image = `sha-39a0522`
  ```bash
  curl -X POST "$RENDER_DEPLOY_HOOK&imgURL=ghcr.io%2Fkiwizz69%2Fexcuses-as-a-service%3Asha-39a0522"
  curl -i "$APP_URL/excuses/random"   # → 200
  ```
- **Smoke test** (A2.3), prédiction : `image` rouge à l'étape Smoke test, pas de push, `deploy` sauté, donc deploy hook **non appelé**. Constat (run 49600076912) : exactement ça — `curl: (22) The requested URL returned error: 500`, étape `Push image` non exécutée, `deploy` skipped, `notify-ko` déclenché. ✅
- `git apply -R patches/04-piege-qui-passe.patch` + commit « revert: tirage aléatoire » → pipeline **vert** (run 49600621202).

### Fiche d'incident — `/excuses/random` renvoie 500 après le « refactor » du tirage aléatoire

- **Date / Auteur de la fiche** : 15/12/2026 — Baptiste FUSCIELLO
- **Commit / PR incriminé** : `83a3f2e` « refactor: tirage aléatoire » (branche `sabotage-04`, fusionné sur `main` par `2e7c5eb` ; image publiée : `sha-d4b5d7f`)
- **Symptôme observé** : `GET /excuses/random` → **HTTP 500** `{"statusCode":500,"message":"Internal server error"}` ; `/health` et `/excuses` restent en 200. Log applicatif : `QueryFailedError: function rand() does not exist` (code PostgreSQL 42883).
- **Job(s) en échec** : aucun avant le correctif (pipeline entièrement vert, image `sha-d4b5d7f` publiée). Après ajout du smoke test : job `image`, étape `Smoke test` (`curl -f` → exit 22).
- **Cause racine** : `src/excuses/excuses.service.ts:21` — `.orderBy('RANDOM()')` remplacé par `.orderBy('RAND()')`, fonction **MySQL** inexistante en **PostgreSQL**. La chaîne SQL est passée telle quelle à la base : ni TypeScript ni ESLint ne peuvent la valider.
- **Garde-fou qui aurait dû l'attraper** : un test e2e de `GET /excuses/random` sur une vraie base, ou le **smoke test** de l'image.
- **Pourquoi il est passé** : **trou de couverture**. Le test unitaire du service mocke le repository (`createQueryBuilder` n'est jamais exécuté contre Postgres) et aucun test e2e ne couvre `/excuses/random` (seulement `/health`, `/excuses`, `POST /excuses`, `POST /excuses/:id/vote`). Le code compile, le lint passe, aucune dépendance ni secret ne change → Trivy et gitleaks n'ont rien à dire. `/health` ne touche pas la base : un check de santé seul n'aurait rien vu non plus.
- **Correctif** : `git apply -R patches/04-piege-qui-passe.patch` → commit `e8c705e` « revert: tirage aléatoire » (retour à `RANDOM()`), pipeline vert. En prod : redéploiement de `sha-39a0522` via le deploy hook (retour arrière S2) puis de la nouvelle image.
- **Action préventive** : smoke test dans le job `image` (`curl -f` sur les routes qui touchent la base) **avant** le push et le déploiement — en place ; ajouter un test e2e `GET /excuses/random` (200 + forme de l'objet) ; revue de PR obligatoire pour les « refactors » qui touchent à du SQL brut ; à terme, un smoke test post-déploiement sur `APP_URL` qui déclenche le retour arrière automatique.

## Partie B — Sous le capot

### 1. Tag `v6` déplacé vers un commit compromis

Un tag Git est une **étiquette mobile** : le propriétaire du dépôt (ou un attaquant qui a volé ses accès) peut le **redéplacer** vers n'importe quel commit. `uses: docker/build-push-action@v6` exécute donc **le code vers lequel pointe `v6` au moment du run** : du jour au lendemain, et sans aucun changement dans notre dépôt, le pipeline exécute du code malveillant… avec nos droits : `GITHUB_TOKEN` en `packages: write` (pousser une image piégée sur GHCR, que Render déploierait), accès aux secrets du job (deploy hook, webhook), au code source. C'est une attaque **supply chain** (cf. tj-actions/changed-files en 2025).

Un **SHA complet** désigne un contenu **immuable** : le commit `c3c9e26…` sera toujours exactement ce code (on ne peut pas fabriquer un autre commit de même SHA). Le commentaire `# v7.4.0` garde la lisibilité ; la mise à jour devient un changement **explicite et relu** (Dependabot/Renovate savent mettre à jour un SHA épinglé).

### 2. Faux positif vs faux négatif

- **Faux positif** (alerte à tort) :
  - gitleaks : une chaîne aléatoire de test, un hash ou une clé d'exemple de la doc (`AKIAIOSFODNN7EXAMPLE`) détectés comme secrets ;
  - Trivy : une CVE dans un paquet présent mais **jamais exécuté** — exactement le `tar` de npm vu au chapitre 1 (le code vulnérable n'était pas utilisé par l'appli), ou une CVE contestée/non applicable à notre usage.
- **Faux négatif** (problème non détecté) :
  - gitleaks : un secret dans un format sans règle (mot de passe maison `DATABASE_URL=postgres://admin:Sup3r…@…` découpé en deux variables, encodé en base64), ou un secret dans l'**historique** alors qu'on ne scanne que l'arbre courant (`dir` vs `git`) ;
  - Trivy : une dépendance vulnérable **pas encore référencée** dans la base de CVE (0-day), un binaire copié à la main sans métadonnées de paquet, ou `--severity HIGH,CRITICAL` qui laisse passer une MEDIUM exploitable.
- **Le plus dangereux ici : le faux négatif.** Un faux positif coûte du temps (pipeline rouge, on enquête, on ajoute une exception justifiée). Un faux négatif donne une **fausse confiance** : le pipeline est vert, le secret ou la faille partent en production et sur un paquet public — c'est exactement le scénario du patch 4 (pipeline vert, prod cassée).

### 3. Pourquoi scanner l'image et pas seulement le source

`npm audit` sur le dépôt ne voit que `package-lock.json`. Ce qui **tourne réellement** en prod, c'est l'image, qui contient aussi :
- l'**OS de base** (paquets Alpine : `musl`, `openssl`, `busybox`…) ;
- le **runtime Node** et ce qu'il embarque (npm et son `tar` vulnérable — invisible pour `npm audit` sur notre projet, attrapé par Trivy) ;
- le résultat de **notre** Dockerfile : seules les deps de prod (`--omit=dev`), mais aussi tout fichier copié par erreur.
Inversement, Trivy sur l'image ignore les devDependencies qui ne partent pas en prod (moins de bruit). On scanne **l'artefact qu'on déploie**, après le build, et **avant** le push.

### 4. Où placer chaque garde-fou pour `/excuses/random`

| Garde-fou | Où | Ce qu'il protège pour `/excuses/random` |
|---|---|---|
| **lint** (ESLint) | job `test`, sur chaque PR, en premier (rapide) | Erreurs de typage/style dans le service — pas le SQL dans une chaîne |
| **test unitaire** | job `test`, sur chaque PR | La logique du service avec un repository mocké (ex. retourne `null` si vide) |
| **test e2e** | job `test` avec Postgres en service, sur chaque PR | **La vraie requête SQL** contre Postgres : `GET /excuses/random` → 200 et un objet `{id,text,votes}` — c'est le test qui manquait au patch 4 |
| **gitleaks** | job `security`, sur chaque PR et push, bloque `image` | Aucun secret dans le code de la route (ou ailleurs) |
| **Trivy** | job `image`, après le build, avant le push | Pas de CVE HIGH/CRITICAL dans l'image qui sert la route (driver `pg`, TypeORM, Node, OS) |
| **smoke test** | job `image`, après Trivy, **avant le push/deploy** | L'**image finale** démarre, se connecte à Postgres, et `curl -f /excuses/random` répond 200 — dernier filet avant la prod |
| (+ post-déploiement) | job `deploy`, après `/version` | `curl -f $APP_URL/excuses/random` en prod, retour arrière sinon |

Du moins cher au plus cher, et le plus tôt possible : tout ce qui peut échouer sur la PR doit y échouer, avant le merge.

### 5. Patchs 1 à 3 : quel garde-fou, et pourquoi pas les autres ?

- **Patch 1 (votes `+= 2`)** → **test unitaire** (`npm test`). Le code est syntaxiquement valide (lint, build OK), aucune dépendance ni secret (Trivy, gitleaks muets). Le smoke test ne vote pas (il ne fait que des GET). Le test e2e `POST /excuses/:id/vote` vérifie aussi `votes === 1` et l'aurait attrapé, mais il ne s'exécute jamais : `npm test` échoue avant lui dans le même job (c'est voulu : le garde-fou le moins cher arrête en premier). Seuls les tests qui encodent la règle métier « exactement +1 » le voient.
- **Patch 2 (`minimist@1.2.5`)** → **Trivy**. La dépendance n'est utilisée nulle part : rien à tester, rien à lint, l'image démarre parfaitement (smoke test vert), pas de secret. Le problème n'est pas un comportement mais une **vulnérabilité connue** d'une version : seule une base de CVE la connaît.
- **Patch 3 (jeton `ghp_…` en dur)** → **gitleaks**. Une constante exportée inutilisée : compile, passe le lint et les tests, n'ajoute aucun paquet (Trivy scanne les paquets/OS, pas le contenu de `dist/` à la recherche de jetons), ne change aucune route. Seul un scanner de secrets reconnaît le **format** `ghp_` + 36 caractères (règle `github-pat`). Et c'est le seul qui doit bloquer **avant** que le secret parte dans un dépôt/une image publique.

Conclusion : chaque garde-fou voit une **classe** de problèmes et est aveugle aux autres — d'où la défense en profondeur, et le patch 4 montre ce qui arrive quand une classe (le comportement réel contre la vraie base) n'est couverte par aucun.

## Pour aller plus loin — non fait

hadolint, `gitleaks git` avec `fetch-depth: 0`, `trivy fs`.
