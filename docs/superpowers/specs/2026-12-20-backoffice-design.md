# Backoffice : la famille se gère depuis le site

Date : 2026-12-20. Statut : conception à valider.

## Intention

Aujourd'hui, la famille (prénom de l'enfant, personnes qui écrivent, messages rapides, horaires de nuit) est le secret `FAMILY`, un JSON posé avec `wrangler secret put` ; les numéros WhatsApp sont le secret `WHATSAPP`, le code famille le secret `FAMILY_CODE`. Changer quoi que ce soit demande un terminal.

Deux raisons de changer :

1. **L'administratrice** veut ajouter des personnes (et retoucher la famille) depuis une page, sans `wrangler` ni JSON.
2. **Le projet doit être réutilisable par n'importe quel parent, y compris quelqu'un qui n'a jamais ouvert de terminal.** Le backoffice est la première moitié de ce chemin ; la seconde est une installation par le bouton « Deploy to Cloudflare » (phase 2, esquissée plus bas).

## Objectifs

- Une page `/admin/`, protégée par un **code administrateur** distinct du code famille, où l'on gère : le prénom de l'enfant, les personnes (nom affiché, couleur, WhatsApp), les messages rapides, les horaires de nuit, le code famille.
- La famille vit dans D1, plus dans des secrets. Une saisie invalide est refusée champ par champ à l'enregistrement : elle n'atteint jamais l'iPad (aujourd'hui une faute dans `FAMILY` rend tout le site indisponible, 503).
- L'installation existante bascule sans ressaisie : la famille, WhatsApp et le code famille actuels sont repris depuis les secrets.
- Rien ne change pour les pages d'envoi et l'iPad, hormis l'origine des données de `?config`.

## Non-objectifs

- Comptes individuels, mots de passe par personne : le code famille reste partagé.
- Modération ou lecture des messages depuis le backoffice.
- Ajouter des sons ou des thèmes depuis le backoffice : `SOUNDS` et `THEMES` restent des constantes (contrainte `CHECK` de D1, classes CSS).
- Plusieurs enfants ou plusieurs iPad.
- Limitation du nombre d'essais de code (pas plus qu'aujourd'hui pour le code famille ; voir Risques).
- Le bouton « Deploy to Cloudflare » lui-même : phase 2, conçue après un essai jetable.

## Anti-objectifs (échec même si « ça marche »)

- Un instant où le site installé est utilisable, ou réclamable, sans code choisi par le parent.
- Une page ou une réponse d'API publique (code famille) qui laisse voir un numéro de téléphone, une clé CallMeBot, une empreinte de code ou le code administrateur.
- Une modification du backoffice qui casse l'historique ou les messages sauvegardés d'une personne.
- Sortir de l'offre gratuite de Cloudflare dans un usage normal.

## Contraintes

- **Offre gratuite Cloudflare** : 10 ms de CPU par requête, 100 000 requêtes et 5 millions de lignes D1 lues par jour. L'iPad interroge l'API toutes les 3 s (jusqu'à 28 800 requêtes par jour).
- **Migrations additives** (`d1/migrations/`), appliquées avant la publication du nouveau code ; ne jamais modifier une migration appliquée.
- **Pages** : HTML autonome, CSS et JS inline, JS ES5 minifié à la main sur une ligne par fonction, textes insérés par `textContent`. Le backoffice suit ce style, même s'il ne tourne pas sur le vieil iPad.
- **Seul `public/` est servi** ; l'API reste sous `/api/` (`run_worker_first`).
- **La clé d'une personne est définitive** : `messages.sender`, `saved_messages.sender` et `child_messages.recipient` y sont rattachés.
- Tests de l'API en PHP sans framework (`tests/api_test.php`), lancés dans Docker par `scripts/test.sh`.

## Approches envisagées

| | Codes | Avantage | Limite |
|---|---|---|---|
| A | Code famille et code admin demandés à l'installation, en secrets | Jamais de site sans code | Changer le code famille passe par le tableau de bord Cloudflare |
| B | Aucun secret ; le premier visiteur choisit les codes | Tout se change depuis le site | Un inconnu peut réclamer l'installation avant le parent (les adresses neuves se repèrent dans les journaux publics de certificats) ; s'en sortir demande de vider la base |
| **C (retenue)** | **Seul le code admin est un secret, demandé à l'installation ; le code famille est en base, géré par le backoffice** | Personne ne peut réclamer l'installation ; le code le plus partagé, donc le plus susceptible de devoir changer, se change depuis le site | Changer le code admin passe par le tableau de bord Cloudflare (rare) |

Choisie par l'utilisatrice le 2026-12-20, code administrateur demandé par le bouton.

## Conception

### Données (migration `0002_family.sql`, additive)

- `family` : une seule ligne (`id = 1`, contrainte `CHECK`) : `child`, `night_start`, `night_end` (minutes depuis minuit), `code_salt`, `code_hash`, `updated_at`.
- `senders` : `key` (clé primaire, `^[a-z][a-z0-9_-]{0,31}$`), `label`, `theme` (`CHECK` sur les thèmes), `position`, `archived` (0/1), `whatsapp_phone`, `whatsapp_apikey`, `created_at`.
- `quick_messages` : `id`, `body`, `sound` (`CHECK` sur les sons), `position`.

Les tables existantes ne bougent pas.

### Source de la famille

`familyConfig()` lit désormais D1 au lieu du secret. Une famille « inutilisable » n'existe plus en base (la validation se fait à l'écriture) ; restent deux états :

- **pas encore configurée** (aucune ligne `family`) : l'API publique répond 503 avec un motif distinct, et les pages affichent « Famille pas encore configurée : rendez-vous sur /admin/ » au lieu de « Configuration de la famille incorrecte » ;
- **configurée** : comportement actuel.

**Reprise des secrets (bascule de l'installation existante).** Si la table `family` est vide et que `FAMILY` est un JSON valide, le Worker l'importe, avec `WHATSAPP` et `FAMILY_CODE`, en une seule transaction (`db.batch`), à la première requête. L'import ne peut réussir qu'une fois (insertion conditionnée à l'absence de la ligne `id = 1`) ; deux requêtes simultanées ne doublent rien. Ensuite les secrets sont ignorés et le README dit de les supprimer. Le code famille importé n'est pas soumis à la longueur minimale (voir plus bas) : il continue de fonctionner sur les appareils.

### Code famille

Stocké sous forme d'empreinte : SHA-256 d'un sel aléatoire de 16 octets concaténé au code, comparée avec `timingSafeEqual`. Pas de PBKDF2 : chaque requête de l'iPad vérifie le code, et des dizaines de milliers d'itérations dépasseraient les 10 ms de CPU. L'empreinte ne protège que contre une lecture directe de la base, qui suppose déjà l'accès au compte Cloudflare.

Un nouveau code choisi dans le backoffice fait au moins 12 caractères (le README recommande déjà quatre ou cinq mots). Le changer déconnecte tous les appareils, qui redemandent le code : la page le dit avant d'enregistrer.

### Code administrateur

Secret `ADMIN_CODE`, comparé comme aujourd'hui `FAMILY_CODE` (`sameSecret`). Absent : le backoffice répond 503 « Code administrateur non configuré » et le reste du site fonctionne normalement. Le code administrateur n'ouvre pas l'API publique et le code famille n'ouvre pas le backoffice.

### API d'administration

Chemin `/api/admin`, en-tête `X-Admin-Code`, réponses JSON avec les mêmes en-têtes que l'API publique.

- `GET` : toute la famille, personnes archivées comprises, **sans** clé CallMeBot (seulement `whatsapp_apikey_set: true/false`), **sans** sel ni empreinte (seulement `family_code_set`).
- `POST action=save_family` : le document complet (prénom, horaires, personnes, messages rapides). Validé en entier puis écrit en une transaction ; l'ordre des listes devient `position`. Règles :
  - une personne sans clé est une création : la clé est dérivée du nom (minuscules, accents retirés, `-2`, `-3`… en cas de doublon, y compris avec une personne archivée) ;
  - une personne existante garde sa clé ; une clé absente du document n'est pas supprimée (refus explicite : on archive) ;
  - `whatsapp_apikey` vide ou absent = garder la clé enregistrée ; un indicateur explicite l'efface ;
  - au moins une personne non archivée.
- `POST action=set_family_code` : `{ code }`, au moins 12 caractères.

Le choix d'un document complet plutôt que d'actions par élément suit l'usage de la page (on retouche puis on enregistre) et garde une seule validation, la même que l'import.

### Archiver plutôt que supprimer

Archiver une personne la retire de `?config` (accueil, liste des destinataires de l'iPad) et fait refuser ses envois (« Expéditeur inconnu. ») ; son historique et ses messages sauvegardés restent en base, et la restaurer la rend telle qu'elle était. Supprimer pour de bon n'est pas proposé.

### Page `/admin/`

`public/admin/index.html`, même style que les autres pages. Le code administrateur est demandé puis gardé en `localStorage` (bouton « Se déconnecter »), comme le code famille.

```
┌─ Petit Messager · Administration ──────────────────┐
│ Enfant        [ Léo                ]               │
│                                                    │
│ Personnes qui écrivent                             │
│  ● Papa    prune ▾   WhatsApp +33… ✓ clé  ↑ ↓      │
│     Lien : …/envoyer/?de=papa   [Copier]  [Archiver]│
│  ● Mamie   menthe ▾  WhatsApp —          ↑ ↓       │
│  [+ Ajouter une personne]                          │
│  Archivées : Tonton [Restaurer]                    │
│                                                    │
│ Messages rapides                                   │
│  À table ! 🍝            carillon ▾  ↑ ↓  ✕        │
│  [+ Ajouter]                                       │
│                                                    │
│ Nuit : de [21:00] à [09:00]                        │
│                                                    │
│ [ Enregistrer ]                                    │
│                                                    │
│ Code famille  [ nouveau code ]  [Changer]          │
└────────────────────────────────────────────────────┘
```

Les erreurs de validation renvoyées par l'API s'affichent à côté du champ concerné. La page rappelle aussi l’adresse de l’iPad (`/ipad/`). L’accueil (`public/index.html`) gagne un lien discret vers `/admin/`.

### Ce qui change ailleurs

- `notifyPhone()` lit le téléphone et la clé dans `senders`.
- `tests/api_test.php` : l'existant passe tel quel (la famille de test est importée depuis `docker/worker.env`) ; nouveaux tests pour l'administration (codes séparés, validation, clés stables, archivage, clé CallMeBot jamais renvoyée, changement du code famille, import unique) et pour l'état « pas encore configurée ». `docker/worker.env` gagne `ADMIN_CODE`. Une famille vide se teste avec un second projet compose ou une remise à zéro documentée : au choix du constructeur.
- README : installation sans JSON (secret `ADMIN_CODE`, puis `/admin/`), section de bascule pour une installation existante. `CLAUDE.md` : architecture et valeurs dupliquées mises à jour. CHANGELOG.

## Phase 2, esquisse (conçue après un essai jetable)

D'après la documentation Cloudflare des « Deploy to Cloudflare buttons » : le bouton copie le dépôt public dans le compte GitHub ou GitLab du parent, crée la base D1, peut lancer les migrations via le script `deploy` de `package.json`, et lit les secrets attendus dans `.dev.vars.example` (description par secret dans `package.json`, bloc `cloudflare.bindings`). À vérifier par l'essai : la saisie effective de `ADMIN_CODE` sur l'écran d'installation, le comportement de notre injection de `database_id` dans `deploy.yml` quand l'identifiant est déjà écrit, l'arrêt propre de `deploy.yml` dans une copie sans configuration GitHub. La phase 1 ne doit rien empêcher de cela : aucune étape d'installation ne doit exiger autre chose que le secret `ADMIN_CODE` et une base migrée.

## Risques

- **Essais de code à répétition** : ni le code famille ni le code admin ne limitent les essais. Le code admin choisi à l'installation doit être long ; le README et la description du secret au bouton le disent. Un limiteur (binding Rate Limiting de Workers) pourra venir plus tard.
- **Lignes D1 lues** : lire la famille à chaque requête de l'iPad coûte environ dix lignes, soit de l'ordre de 300 000 lignes par jour pour 28 800 requêtes, loin des 5 millions. Le constructeur peut se contenter de lire l'empreinte du code sur le chemin de l'iPad.

## Laissé au constructeur

Découpage des fonctions du Worker, forme exacte des messages d'erreur, détail du JSON de `save_family`, mise en page précise du backoffice dans le style existant, stratégie de test de l'état vide.

## Choix faits sans l'utilisatrice (à vérifier à la relecture)

1. Archivage au lieu de suppression des personnes.
2. Clé dérivée du nom, non modifiable, affichée avec le lien à envoyer.
3. Clé CallMeBot en écriture seule.
4. Empreinte SHA-256 salée plutôt que PBKDF2, à cause des 10 ms.
5. Longueur minimale de 12 caractères pour un nouveau code famille.
6. Import automatique des secrets à la première requête, puis secrets ignorés.
7. Enregistrement du document complet plutôt qu'action par élément.
8. Lien vers `/admin/` sur l'accueil.
