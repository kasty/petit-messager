# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Projet

Mini-application familiale : des proches envoient depuis leur téléphone des messages qui s'affichent en grand sur l'iPad d'un enfant, qui peut leur répondre ; la famille est un JSON (secret `FAMILY`, modèle `family.example.json`). Hébergée sur Cloudflare Workers + D1 (offre gratuite), déployée par `.github/workflows/deploy.yml` à chaque push sur `main` : tests, migrations D1, `wrangler deploy`, puis vérification du site publié (procédure, secrets et variables dans le README). Pas de build, pas de framework, pas de dépendance côté site : `package.json` ne sert qu'à figer la version de wrangler, et NoSleep.js est copié inline (voir Architecture). Tests de l'API en PHP sans framework (`tests/api_test.php`, simple client HTTP), lancés par `scripts/test.sh` en local et par `.github/workflows/tests.yml` sur chaque PR.

## Architecture

- `src/worker.js` : **unique** point d'entrée backend (JSON), servi au chemin `/api/messages.php` (hérité de la version PHP, appelé par les pages). Authentification par en-tête `X-Family-Code` comparé au secret `FAMILY_CODE` (empreintes SHA-256, `timingSafeEqual`). La famille (enfant, expéditrices avec libellé et thème, messages rapides, horaires de nuit) est le secret `FAMILY`, lu et validé par `familyConfig()` seule : inutilisable → 503 sur toutes les requêtes. `GET ?config` la renvoie aux pages, champ par champ, sans aucun secret. `GET` renvoie sinon le dernier message (ou la liste sauvegardée avec `?saved=<expéditrice>`, l’historique avec `?history=<expéditrice>`, `?child=<destinataire>` les messages que l’enfant lui a écrits) ; `POST` dispatche sur le champ `action` (`send`, `acknowledge`, `save`, `unsave`, `clear_history`, `child_send`). Les messages de l’enfant vont dans la table `child_messages`, jamais dans `messages` que lit l’iPad ; `child_send` (champ `recipient` : une clé de `senders`) prévient par WhatsApp (API gratuite CallMeBot, via `ctx.waitUntil` après la réponse) le numéro de la destinataire, déclaré sous sa clé dans le secret `WHATSAPP`. `clear_history` masque les messages (`history_cleared = 1`) sans les supprimer : l’iPad lit la dernière ligne de `messages`. Seuls les 30 derniers messages sont conservés.
- `public/` : seul dossier servi (static assets, `wrangler.jsonc`), en-têtes dans `public/_headers` ; les réponses de l'API posent les leurs dans `src/worker.js`.
- `public/envoyer/index.html` : page d'envoi, l'expéditrice vient du paramètre d'URL `?de=<clé>` (la première déclarée sinon), son thème couleur de la classe `theme-<thème>`. Après un envoi, elle interroge l'API toutes les 3 s pour afficher l'accusé de lecture.
- `public/ipad/index.html` : écran de l’enfant, interroge l'API toutes les 3 s, joue le son associé au message et envoie `acknowledge` quand l’enfant touche « J'ai compris ». Le bouton « Écrire » envoie `child_send`. Le jour (hors `night` de la configuration, 21 h – 9 h par défaut), la page empêche la mise en veille avec NoSleep.js 0.12.0, copié inline tel quel (Wake Lock natif s'il existe, sinon une vidéo avec piste audio silencieuse) ; la nuit elle le relâche pour laisser agir le verrouillage automatique d’iOS.
- `public/index.html` : accueil, liens vers la page d’envoi de chaque expéditrice et vers l’iPad, construits depuis `?config`.
- Pages entièrement autonomes : CSS et JS inline, JS ES5 minifié à la main sur une ligne par fonction (compatibilité des vieux iPad). Garder ce style. Seule bibliothèque tierce : NoSleep.js, dans son propre `<script>` de `public/ipad/index.html`. Le code famille et les préférences par appareil sont en `localStorage` ; ce qui doit survivre à un changement d'appareil va en base.

### Valeurs dupliquées à garder synchronisées

Les expéditrices ne sont pas dupliquées : elles viennent du secret `FAMILY`. Les sons (`doux`, `carillon`, `pop`, `urgent`, `aucun`) sont une contrainte `CHECK` de D1, la constante `SOUNDS` de `src/worker.js` et des listes en dur dans les pages HTML : un ajout touche les trois, plus une migration. `aucun` (« Pas de son ») n'a pas de fichier audio : les pages le testent à part. Les thèmes (`prune`, `menthe`, `corail`, `ciel`) sont la constante `THEMES` et des classes `theme-*` dans le CSS des pages.

## Base de données

- `d1/migrations/NNNN_*.sql` (SQLite) : appliquées par `wrangler d1 migrations apply` au déploiement, et en local par `docker/worker-entrypoint.sh`. Toute évolution de schéma = nouvelle migration.
- Une migration doit être **additive** (elle passe avant la publication du nouveau code : elle ne supprime que ce que la version en ligne n'utilise plus). Wrangler n'enregistre que le nom des migrations, sans checksum : ne jamais modifier une migration déjà appliquée, rien ne le détecterait.
- L'identifiant de la base (`database_id`) n'est pas versionné : le déploiement l'ajoute à `wrangler.jsonc` depuis la variable GitHub `D1_DATABASE_ID`.
- Un `.gitignore` global qui ignore `*.sql` masque les migrations : les ajouter alors avec `git add -f`.

## Sons

`public/sounds/*.wav` sont générés par `node scripts/generate-chime.mjs`. Les balises `<audio>` les référencent avec un paramètre `?v=N` pour casser le cache : l'incrémenter dans les pages quand un son change.

## Tester localement

Aucun outil ne doit être installé sur la machine : passer par Docker.

Environnement complet : `scripts/dev.sh` lance `docker-compose.yml` (service `worker` : `wrangler dev` dans l'image `docker/worker.Dockerfile`, wrangler installé hors du dépôt), attend que le site réponde puis ouvre la page d'envoi et celle de l'iPad sur `http://localhost:8765` (port modifiable avec `MESSAGER_PORT`). Base D1 locale dans le volume `d1-data`, secrets de test dans `docker/worker.env` (code famille `test`, destinataire WhatsApp lu dans `WHATSAPP_PHONE` et `WHATSAPP_APIKEY`). Le conteneur monte tout le dépôt et y écrit `.wrangler/`. Appeler l'API avec `curl -H 'X-Family-Code: test' ...`.

Tests : `scripts/test.sh` démarre le même compose sous un autre nom de projet (`petit-messager-tests`, port 8766, base neuve détruite à la fin), puis le service `tests` (profil `test`) lance `php -l` sur les tests, `tests/api_test.php` contre `http://worker:8787` et `tests/assets_test.php`, qui vérifie que le site ne sert que `public/`. Un nouveau comportement de l'API s'y teste. `docker compose down -v` repart d'une base vide (nécessaire après une modification de `d1/migrations/`).

## Sécurité

Seul `public/` est servi : rien d'autre du dépôt n'est en ligne, `tests/assets_test.php` le vérifie en local et sur le site déployé. Aucune donnée de famille ni secret dans le dépôt : `FAMILY_CODE`, `FAMILY` et `WHATSAPP` sont des secrets Wrangler. Les textes des messages s'insèrent dans le DOM via `textContent`, jamais `innerHTML`.
