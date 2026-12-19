# Backoffice — plan de mise en œuvre

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** la famille (enfant, personnes, WhatsApp, messages rapides, nuit, code famille) passe du secret `FAMILY` à D1 et se gère depuis `/admin/`, protégé par le secret `ADMIN_CODE`.

**Architecture :** deux nouveaux modules ES importés par `src/worker.js` (qui reste le seul point d'entrée) : `src/family.js` (validation, lecture, écriture, import des anciens secrets, empreinte du code) et `src/admin.js` (API `/api/admin`). L'API publique lit la famille en base ; une page autonome `public/admin/index.html` appelle l'API d'administration.

**Tech Stack :** Cloudflare Workers (ES modules, Web Crypto), D1 (SQLite), wrangler 4.176.0 ; pages HTML/JS ES5 inline ; tests PHP 8.3 sans framework dans Docker.

**Spec :** `docs/superpowers/specs/2026-12-20-backoffice-design.md`

## Global Constraints

- Offre gratuite : 10 ms de CPU par requête ; pas de PBKDF2, empreinte = SHA-256(sel ‖ code), sel aléatoire de 16 octets, en hexadécimal.
- Migration additive `d1/migrations/0002_family.sql` ; ne pas toucher `0001_initial.sql`. Ajouter avec `git add -f` si un `.gitignore` global masque `*.sql`.
- Clé de personne : `^[a-z][a-z0-9_-]{0,31}$`, définitive une fois créée.
- `SOUNDS` = `doux, carillon, pop, urgent, aucun` ; `THEMES` = `prune, menthe, corail, ciel` (inchangés).
- Nouveau code famille : 12 caractères au moins (en points de code). Le code importé n'y est pas soumis.
- Jamais dans une réponse : `whatsapp_apikey`, `code_salt`, `code_hash`, `ADMIN_CODE`. Le téléphone n'apparaît que dans `GET /api/admin`.
- Pages : CSS et JS inline, JS ES5 minifié à la main sur une ligne par fonction, textes via `textContent`.
- Commits : auteur et committer `Marie Gossé <mariegosse@gmail.com>` (`--author` et `GIT_COMMITTER_NAME`/`GIT_COMMITTER_EMAIL`, le `user.email` global est une autre adresse), aucune mention de Claude.
- Tests : `scripts/test.sh` doit finir vert à la fin de chaque tâche.

## Review Focus

1. **Deux requêtes simultanées au premier démarrage** (l'iPad et un téléphone juste après le déploiement) : l'import ne doit ni échouer ni doubler une personne ou un message rapide. → test « import idempotent » (tâche 1).
2. **Une famille invalide envoyée au backoffice** : rien ne doit être écrit, même partiellement, et l'iPad doit continuer de fonctionner. → test « 400 n'écrit rien » (tâche 2).
3. **Une personne retirée du document au lieu d'être archivée** (bug de page, vieille page ouverte) : refus, pas de suppression silencieuse. → test « clé manquante → 400 » (tâche 2).
4. **Un envoi depuis la page d'une personne archivée** (ancien lien sur un téléphone) : refus clair, historique intact. → test « archivée : envoi refusé, données conservées » (tâche 2).
5. **Une installation neuve sans code famille choisi** : aucun code ne doit ouvrir l'API publique. → test « famille sans code → 503 pour tout code » (tâche 3).

---

### Task 1 : famille en base, reprise des secrets

**Files :**
- Create : `d1/migrations/0002_family.sql`, `src/family.js`
- Modify : `src/worker.js` (supprimer `validSenders`, `familyConfig`, la lecture de `env.FAMILY`/`env.WHATSAPP`/`env.FAMILY_CODE` ; `handleApi`, `notifyPhone`)
- Test : `tests/api_test.php`

**Interfaces :**
- Produces (`src/family.js`, tous exportés) :
  - `SOUNDS`, `THEMES` (déplacés depuis `worker.js`, qui les importe).
  - `loadFamily(db) -> Promise<Family|null>` ; `null` si aucune ligne `family`. `Family = { child, night: { start, end } /* minutes */, senders: [{ key, label, theme, archived /* bool */, whatsapp_phone, whatsapp_apikey }] /* ordre de position */, quick_messages: [{ body, sound }], code: { salt, hash } | null }`.
  - `importFromSecrets(db, env) -> Promise<void>` : ne fait rien si `env.FAMILY` est absent ou invalide.
  - `validateFamilyDocument(doc, existingKeys: string[], { allowNewKeys = false } = {}) -> { family } | { fields: { [path]: message } }`. `doc = { child, night: { start: 'HH:MM', end: 'HH:MM' }, senders: [{ key?, label, theme, archived?, whatsapp_phone?, whatsapp_apikey?, clear_whatsapp_apikey? }], quick_messages: [{ body, sound }] }`. Chemins d'erreur : `child`, `night.start`, `night.end`, `senders`, `senders.N.label`, `senders.N.theme`, `senders.N.key`, `senders.N.whatsapp_phone`, `senders.N.whatsapp_apikey`, `quick_messages`, `quick_messages.N.body`, `quick_messages.N.sound`. Le `family` rendu porte les clés définitives et `whatsapp_apikey: null` pour « garder l'actuelle ».
  - `saveFamily(db, family, { onlyIfEmpty = false } = {}) -> Promise<void>` : une seule `db.batch`.
  - `keyFromLabel(label, takenKeys: Set<string>) -> string`.
  - `hashFamilyCode(code, saltHex) -> Promise<string>` ; `checkFamilyCode(family, provided) -> Promise<boolean>` ; `setFamilyCode(db, code) -> Promise<boolean>` (false si aucune ligne `family`).

- [ ] **Step 1 : migration `0002_family.sql`**

Trois tables, commentaires en français comme `0001` :
- `family` : `id INTEGER PRIMARY KEY CHECK (id = 1)`, `child TEXT NOT NULL`, `night_start INTEGER NOT NULL`, `night_end INTEGER NOT NULL`, `code_salt TEXT`, `code_hash TEXT`, `updated_at INTEGER NOT NULL`.
- `senders` : `key TEXT PRIMARY KEY`, `label TEXT NOT NULL`, `theme TEXT NOT NULL CHECK (theme IN ('prune','menthe','corail','ciel'))`, `position INTEGER NOT NULL`, `archived INTEGER NOT NULL DEFAULT 0`, `whatsapp_phone TEXT`, `whatsapp_apikey TEXT`, `created_at INTEGER NOT NULL`.
- `quick_messages` : `id INTEGER PRIMARY KEY`, `body TEXT NOT NULL`, `sound TEXT NOT NULL CHECK (sound IN ('doux','carillon','pop','urgent','aucun'))`, `position INTEGER NOT NULL`.

- [ ] **Step 2 : tests qui doivent continuer de passer, plus l'import idempotent**

Les tests existants de `tests/api_test.php` sont la preuve de l'import (la famille de test vient de `FAMILY` dans `docker/worker.env`). Ajouter, juste après l'attente de l'API, un test qui lance 5 requêtes `GET ?config` en parallèle avec `curl_multi_*` (disponible dans `php:8.3-cli`, vérifié) **avant tout autre appel à l'API**, puis :

```php
[$status, $json] = request('GET', '?config');
check('import simultané : 2 personnes, sans doublon', $status === 200 && array_column($json['family']['senders'], 'key') === ['papa', 'mamie']);
check('import simultané : 2 messages rapides', count($json['family']['quick_messages']) === 2);
```

La boucle d'attente actuelle (`request('GET')` répétée) déclenche elle aussi l'import : faire passer ce test avant elle, en attendant la disponibilité par `GET /` (assets) plutôt que par l'API.

- [ ] **Step 3 : lancer `scripts/test.sh`** — attendu : échec (tables absentes ou import inexistant).

- [ ] **Step 4 : implémenter `src/family.js`**

- Lecture : une `db.batch` de trois `SELECT` (`family` id 1 ; `senders` par `position` ; `quick_messages` par `position`).
- Validation (règles du spec ; limites choisies ici) : `child` non vide, 40 caractères au plus ; 1 à 20 personnes, au moins une non archivée ; `label` non vide, 40 caractères au plus ; `theme` dans `THEMES` (strict) ; une `key` fournie doit figurer dans `existingKeys` sauf `allowNewKeys` (alors elle doit respecter le motif) ; chaque clé de `existingKeys` doit figurer dans le document (sinon `senders` : « Une personne a disparu : archivez-la plutôt. ») ; téléphone : espaces retirés, `^\+[0-9]{6,15}$`, ou vide ; clé CallMeBot : sans espace, 64 caractères au plus ; un téléphone sans clé (ni fournie ni enregistrée) est une erreur sur `senders.N.whatsapp_apikey` ; 0 à 30 messages rapides, `body` passé par `normalizeBody` (à déplacer avec `toText` et `PHP_TRIM` dans `family.js`, exportés) et non vide, `sound` dans `SOUNDS` ; `night.start`/`night.end` au format `minutesOfDay` (à déplacer aussi). Tous les champs fautifs sont rapportés d'un coup.
- `keyFromLabel` :

```
base = label en minuscules → NFD, retirer \p{M} → remplacer chaque suite de [^a-z0-9] par '-' → retirer les '-' en bord
si base ne commence pas par une lettre : base = 'p-' + base ; si base vide : base = 'personne'
base = base.slice(0, 28), sans '-' final
key = base ; n = 2 ; tant que takenKeys contient key : key = base + '-' + n++
```

- `saveFamily` : `family` en `INSERT … ON CONFLICT(id) DO UPDATE` (sans toucher `code_*`) ; personnes en `INSERT … ON CONFLICT(key) DO UPDATE`, `whatsapp_apikey = COALESCE(excluded.whatsapp_apikey, senders.whatsapp_apikey)` sauf effacement demandé (valeur `''` → `NULL`) ; messages rapides : `DELETE` puis `INSERT` avec `id = position + 1`. Avec `onlyIfEmpty`, toutes les écritures deviennent `INSERT OR IGNORE`, sans `DELETE` : un second import simultané n'écrit rien et ne lève pas d'erreur.
- `importFromSecrets` : convertir l'ancien format (`senders` objet clé → `{label, theme}`, thème inconnu → `prune` ; `quick_messages` tableau ou objet, son inconnu → `carillon`, corps vide ignoré ; `night` absente → `21:00`/`09:00` ; WhatsApp de `env.WHATSAPP[key]`), valider avec `allowNewKeys`, `saveFamily(…, { onlyIfEmpty: true })`, puis, si `env.FAMILY_CODE`, poser le code dans la même `batch` par `UPDATE family SET code_salt = ?, code_hash = ? WHERE id = 1 AND code_hash IS NULL`.
- Code : `hashFamilyCode` = hex de SHA-256 de `saltHex + code` ; `checkFamilyCode` compare les deux empreintes avec `crypto.subtle.timingSafeEqual` (false si `family.code` est null) ; `setFamilyCode` tire 16 octets avec `crypto.getRandomValues`.

- [ ] **Step 5 : brancher `src/worker.js`**

`handleApi` : `if (!env.DB) → 503 'Configuration incorrecte.'` ; `let family = await loadFamily(db)` ; si `null`, `await importFromSecrets(db, env)` puis relire ; toujours `null` → 503 `{ error: 'Famille pas encore configurée : rendez-vous sur /admin/.' }` ; `family.code === null` → 503 `{ error: 'Code famille pas encore choisi : rendez-vous sur /admin/.' }` ; puis la vérification du code (401) comme aujourd'hui avec `checkFamilyCode`. `senderKeys` = clés des personnes **non archivées** ; `?config` ne renvoie qu'elles, champs inchangés (`key`, `label`, `theme`). `notifyPhone(origin, child, sender, body)` reçoit l'objet personne au lieu de lire `env.WHATSAPP`. Les erreurs D1 de la lecture passent par `query()` (500).

- [ ] **Step 6 : lancer `scripts/test.sh`** — attendu : 79 + 2 vérifications de l'API, 29 des assets, 0 échec.

- [ ] **Step 7 : commit** `feat(worker): famille lue en base, reprise unique des secrets`

---

### Task 2 : API d'administration

**Files :**
- Create : `src/admin.js`, `tests/admin_test.php`
- Modify : `src/worker.js` (routage), `docker/worker.env` (`ADMIN_CODE=admin-test`), `docker-compose.yml` (commande du service `tests`)

**Interfaces :**
- Consumes : tout `src/family.js` (tâche 1) ; `respond`, `query`, `sameSecret`, `parseJson`, `isObject` de `worker.js` (à exporter, ou à déplacer dans `family.js` si un import circulaire gêne : au choix).
- Produces : `handleAdmin(request, env) -> Promise<Response>`, routé par `worker.js` sur le chemin exact `/api/admin`.
  - Auth : `!env.ADMIN_CODE` → 503 `{ error: 'Code administrateur non configuré.' }` ; en-tête `X-Admin-Code` absent ou faux (`sameSecret`) → 401 `{ error: 'Code administrateur incorrect.' }`.
  - `GET` → 200 `{ configured, family_code_set, family }`, `family = null` si non configurée, sinon `{ child, night: { start: 'HH:MM', end: 'HH:MM' }, senders: [{ key, label, theme, archived, whatsapp_phone, whatsapp_apikey_set }], quick_messages: [{ body, sound }] }`.
  - `POST { action: 'save_family', family: doc }` → 200 `{ ok: true, family }` (même forme que `GET`) ou 400 `{ error: 'Certains champs sont incorrects.', fields }`.
  - `POST { action: 'set_family_code', code }` → 200 `{ ok: true }` ; 400 `fields.code` si moins de 12 caractères ; 409 `{ error: 'Enregistrez d’abord la famille.' }` sans famille.
  - Autre action → 400 ; autre méthode → 405 (`Allow: GET, POST`).

- [ ] **Step 1 : écrire `tests/admin_test.php`**

Même squelette que `api_test.php` (fonctions `request` publique et `admin(string $method, ?array $body = null, ?string $code = 'admin-test')` vers `http://worker:8787/api/admin`). Assertions, dans cet ordre :

```php
// Codes séparés
check('admin sans code → 401', admin('GET', null, null)[0] === 401);
check('admin avec le code famille → 401', admin('GET', null, 'test')[0] === 401);
check('API publique avec le code admin → 401', request('GET', '?config', null, 'admin-test')[0] === 401);
// Lecture : famille importée, aucun secret
[$s, $j] = admin('GET');
check('famille importée lue', $s === 200 && $j['configured'] === true && $j['family_code_set'] === true && $j['family']['child'] === 'Léo');
check('aucun secret renvoyé', !preg_match('/"whatsapp_apikey"|code_hash|code_salt|admin-test/', json_encode($j)));
// Enregistrement et import unique
$doc = $j['family']; $doc['child'] = 'Zoé';
check('enregistrement accepté', admin('POST', ['action' => 'save_family', 'family' => $doc])[0] === 200);
check('prénom modifié visible par les pages, import non rejoué', request('GET', '?config')[1]['family']['child'] === 'Zoé');
// 400 n'écrit rien
$bad = $doc; $bad['child'] = 'Autre'; $bad['night']['start'] = '25:00'; $bad['senders'][0]['theme'] = 'rouge';
[$s, $j] = admin('POST', ['action' => 'save_family', 'family' => $bad]);
check('famille invalide → 400 champ par champ', $s === 400 && isset($j['fields']['night.start'], $j['fields']['senders.0.theme']));
check('famille invalide : rien écrit', request('GET', '?config')[1]['family']['child'] === 'Zoé');
// Clés
$add = $doc; $add['senders'][] = ['label' => 'Tata Élodie', 'theme' => 'corail']; $add['senders'][] = ['label' => 'Tata Élodie', 'theme' => 'ciel'];
$keys = array_column(admin('POST', ['action' => 'save_family', 'family' => $add])[1]['family']['senders'], 'key');
check('clés dérivées du nom, sans doublon', $keys === ['papa', 'mamie', 'tata-elodie', 'tata-elodie-2']);
// + renommer papa : clé inchangée et ?history=papa toujours 200
// + document sans mamie → 400 fields['senders']
// + toutes les personnes archivées → 400 ; enfant vide → 400 ; son 'tambour' → 400
// Archivage
// envoyer et sauvegarder un message comme mamie ; archiver mamie →
//   ?config sans mamie ; send sender=mamie → 400 ; restaurer → ?saved=mamie contient toujours le message
// WhatsApp
// papa : téléphone '+33 6 00 00 00 00', clé '123456' → whatsapp_apikey_set true, téléphone '+33600000000', '123456' absent de toute réponse ;
//   réenregistrer sans clé → toujours true ; clear_whatsapp_apikey → false ; téléphone sans clé → 400 fields['senders.0.whatsapp_apikey']
// Code famille (en dernier)
// 'court' → 400 ; 'un code assez long' → 200 ; 'test' → 401 sur l'API publique ; nouveau code → 200
// action inconnue → 400 ; PUT → 405
```

Les lignes en commentaire sont à écrire sur le même modèle, une `check` par flèche.

- [ ] **Step 2 : ajouter `ADMIN_CODE=admin-test` à `docker/worker.env`, `php -l tests/admin_test.php && … php tests/admin_test.php` à la commande du service `tests` (après `api_test.php`, avant `assets_test.php`) ; lancer `scripts/test.sh`** — attendu : échecs de `admin_test.php` (404).

- [ ] **Step 3 : implémenter `handleAdmin` dans `src/admin.js` et le routage dans `worker.js`**

`save_family` : `validateFamilyDocument(doc, clés existantes)` puis `saveFamily`, et la réponse relit la famille. Le corps doit être un objet JSON (`parseJson`), sinon 400.

- [ ] **Step 4 : lancer `scripts/test.sh`** — attendu : tout vert.

- [ ] **Step 5 : commit** `feat(worker): API d'administration de la famille`

---

### Task 3 : installation neuve

**Files :**
- Create : `docker/worker-blank.env`, `tests/setup_test.php`
- Modify : `docker/worker-entrypoint.sh`, `docker-compose.yml`

**Interfaces :**
- Consumes : `/api/admin` (tâche 2), états 503 de la tâche 1.
- Produces : un service compose `worker-blank` (profil `test`), Worker sans `FAMILY` ni `FAMILY_CODE`, `ADMIN_CODE=admin-test`, sa propre base (volume `d1-blank`).

- [ ] **Step 1 : `tests/setup_test.php`** (cible `http://worker-blank:8787/api/`)

```php
[$s, $j] = request('GET', '?config', null, null);
check('installation neuve : 503 qui renvoie vers /admin/', $s === 503 && str_contains($j['error'], '/admin/'));
check('admin : non configurée', admin('GET')[1] === ['configured' => false, 'family_code_set' => false, 'family' => null]);
check('code avant la famille → 409', admin('POST', ['action' => 'set_family_code', 'code' => 'un code assez long'])[0] === 409);
$doc = ['child' => 'Léo', 'night' => ['start' => '21:00', 'end' => '09:00'], 'senders' => [['label' => 'Papa', 'theme' => 'prune']], 'quick_messages' => []];
check('première famille enregistrée', admin('POST', ['action' => 'save_family', 'family' => $doc])[0] === 200);
foreach ([null, '', 'test', 'n’importe quoi'] as $code) {
    check('famille sans code : 503 pour ' . var_export($code, true), request('GET', '?config', null, $code)[0] === 503);
}
check('code famille choisi', admin('POST', ['action' => 'set_family_code', 'code' => 'un code assez long'])[0] === 200);
check('pages ouvertes avec ce code', request('GET', '?config', null, 'un code assez long')[1]['family']['senders'][0]['key'] === 'papa');
check('sans code → 401', request('GET', '?config', null, null)[0] === 401);
```

- [ ] **Step 2 : environnement**

`worker-entrypoint.sh` copie `${WORKER_ENV_FILE:-/app/docker/worker.env}`. `docker/worker-blank.env` ne contient que `ADMIN_CODE=admin-test`. Service `worker-blank` : même image que `worker` (nommer l'image dans `worker` et la réutiliser), `WORKER_ENV_FILE=/app/docker/worker-blank.env`, volumes `.:/app` et `d1-blank:/data`, même healthcheck, profil `test`, sans port publié. Le service `tests` dépend aussi de `worker-blank` (sain) et lance `php -l` puis `php tests/setup_test.php` après `admin_test.php`.

- [ ] **Step 3 : lancer `scripts/test.sh`** — attendu : tout vert (les comportements existent depuis les tâches 1 et 2 ; si un test échoue, corriger le Worker, pas le test). Vérifier aussi que `scripts/dev.sh` ne démarre pas `worker-blank`.

- [ ] **Step 4 : commit** `test: installation neuve configurée depuis le backoffice`

---

### Task 4 : page `/admin/`

**Files :**
- Create : `public/admin/index.html`
- Modify : `public/_headers` (`/admin/*` en `no-store` comme `/envoyer/*`), `public/index.html` (lien), `tests/assets_test.php`

**Interfaces :**
- Consumes : `GET`/`POST /api/admin` (tâche 2), adresse relative `../api/admin`.

- [ ] **Step 1 : `tests/assets_test.php`** — ajouter `/admin/` aux pages servies avec en-têtes de sécurité et à la liste « jamais mis en cache ». Lancer `scripts/test.sh` : attendu, échec sur `/admin/`.

- [ ] **Step 2 : la page**

Reprend la structure et le style visuel de `public/envoyer/index.html` (porte de code, cartes, couleurs des thèmes), clé `localStorage` `messager_admin_code`, bouton « Se déconnecter » qui l'efface. Contenu, dans cet ordre (maquette du spec) : prénom ; personnes (nom, couleur en liste déroulante, téléphone WhatsApp et clé CallMeBot avec « clé enregistrée » / « Effacer la clé », ↑ ↓, « Archiver », lien `envoyer/?de=<clé>` avec « Copier » pour les personnes déjà enregistrées) ; « + Ajouter une personne » ; archivées avec « Restaurer » ; messages rapides (texte, son en liste déroulante avec les cinq sons, ↑ ↓, ✕, « + Ajouter ») ; nuit (deux `<input type="time">`) ; bouton « Enregistrer » ; adresse de l'iPad (`ipad/`) avec « Copier » ; code famille (champ, « Changer », avertissement : « Tous les appareils devront saisir le nouveau code. »), désactivé tant que la famille n'est pas enregistrée. Une réponse 400 affiche chaque message de `fields` sous le champ correspondant (chemin → élément) et un résumé en haut ; un 200 affiche « Enregistré. » et réaffiche la famille renvoyée. Messages d'API affichés par `textContent`. Installation neuve (`configured: false`) : formulaire vide avec une personne à remplir.

`public/index.html` : lien discret « Administration » (`admin/`) en bas de page **et** dans la carte de la porte de code (une installation neuve n'a pas encore de code famille).

- [ ] **Step 3 : lancer `scripts/test.sh`** — attendu : tout vert.

- [ ] **Step 4 : vérification dans un navigateur**

`scripts/dev.sh`, puis sur `http://localhost:8765/admin/` (code `admin-test`) : ajouter une personne, l'archiver puis la restaurer, provoquer une erreur (nuit vide) et voir le message sous le champ, enregistrer ; vérifier sur `/` et `/envoyer/?de=<nouvelle clé>` que la personne apparaît ; changer le code famille et constater que `/ipad/` redemande le code. Capture d'écran de la page à joindre à la PR.

- [ ] **Step 5 : commit** `feat(admin): page d'administration de la famille`

---

### Task 5 : documentation

**Files :**
- Modify : `README.md`, `CLAUDE.md`, `CHANGELOG.md`, `wrangler.jsonc` (commentaire des secrets)
- Delete : `family.example.json` (et ses mentions)

- [ ] **Step 1 :** README : l'installation pose `ADMIN_CODE` (long, quatre ou cinq mots, distinct du code famille) au lieu de `FAMILY_CODE`/`FAMILY`, puis renvoie à `/admin/` (prénom, personnes, WhatsApp, code famille) ; section « Mettre à jour une installation qui utilisait le secret FAMILY » : la famille, `WHATSAPP` et `FAMILY_CODE` sont repris une fois au premier démarrage, ensuite ignorés ; vérifier dans `/admin/` puis les supprimer (`npx wrangler secret delete …` ou tableau de bord Cloudflare). `CLAUDE.md` : architecture (`src/family.js`, `src/admin.js`, `/api/admin`, `public/admin/`), base (tables de `0002`), valeurs dupliquées (les thèmes et les sons sont aussi des `CHECK` de `0002`), tests (`admin_test.php`, `setup_test.php`, `worker-blank`). CHANGELOG : entrée « Ajouté » sous « Non publié ».

- [ ] **Step 2 :** `scripts/test.sh` vert ; `grep -rn "FAMILY\b\|family.example" --include=*.md --include=*.js --include=*.jsonc .` ne laisse que les mentions voulues (import).

- [ ] **Step 3 : commit** `docs: famille gérée depuis le backoffice`

---

### Task 6 : bascule de la production (STOP : production et secrets)

Hors code, après le merge de la PR, chaque point confirmé par l'utilisatrice.

- [ ] **Step 1 :** le déploiement applique `0002` (« 1 migration applied ») ; la vérification du workflow (401 sans code) provoque l'import. Contrôler avec l'utilisatrice sur l'iPad et un téléphone que rien n'a changé.
- [ ] **Step 2 :** l'utilisatrice pose `ADMIN_CODE` (tableau de bord Cloudflare, ou `se secret request` puis `wrangler secret put` sur stdin, jamais affiché) ; elle ouvre `/admin/` et vérifie la famille importée, dont WhatsApp.
- [ ] **Step 3 :** suppression des secrets `FAMILY`, `WHATSAPP`, `FAMILY_CODE`, par l'utilisatrice, après le contrôle ; puis un envoi et une réponse de l'enfant de bout en bout.
