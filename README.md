# Petit Messager

Une mini-application familiale : des proches envoient depuis leur téléphone des messages qui s’affichent en grand sur l’iPad d’un enfant, avec un son, et l’enfant peut leur répondre ou leur écrire. La famille (prénom de l’enfant, personnes qui lui écrivent, messages rapides, horaires de nuit) se règle depuis une page d’administration du site.

Le site se compose de trois pages sans dépendance ni étape de build (un accueil, une page d’envoi par personne, l’écran de l’iPad) et d’une petite API. Il est hébergé sur [Cloudflare Workers](https://developers.cloudflare.com/workers/), avec une base [D1](https://developers.cloudflare.com/d1/), dans l’offre gratuite. Les pages fonctionnent sur de vieux iPad (testé sur un iPad mini 2 sous iOS 12).

## Prérequis

- un compte Cloudflare, gratuit ;
- [Node.js](https://nodejs.org/) 22 sur votre ordinateur, pour lancer `npx wrangler` (l’outil de Cloudflare) pendant l’installation ;
- pour le déploiement automatique : un dépôt GitHub, copie de celui-ci.

L’offre gratuite accepte 100 000 requêtes par jour, remises à zéro à minuit UTC. L’iPad interroge l’API toutes les 3 secondes, soit environ 14 400 requêtes pour 12 heures allumé, et 28 800 s’il ne se met jamais en veille : il reste une large marge. Au-delà de la limite, l’API répond par une erreur jusqu’à minuit UTC ; rien n’est facturé.

## 1. Préparer Cloudflare

Depuis ce dossier :

1. connectez-vous : `npx wrangler login` ;
2. créez la base : `npx wrangler d1 create petit-messager`, et notez son identifiant (`database_id`) ;
3. notez l’identifiant de votre compte (`Account ID`), donné par `npx wrangler whoami`.

### Le code administrateur

Choisissez un code administrateur long et difficile à deviner, par exemple quatre ou cinq mots, que vous serez seul à connaître : l’adresse du site est publique, et ce code ouvre la page d’administration. Ne réutilisez pas un mot de passe personnel. Enregistrez-le avec `npx wrangler secret put ADMIN_CODE` ; Wrangler propose alors de créer le Worker `petit-messager` : acceptez.

La famille elle-même (prénom de l’enfant, personnes qui lui écrivent, messages rapides, horaires de nuit) et le code famille se règlent ensuite depuis le site, sur la page d’administration : voir « 3. Installer sur les appareils ».

## 2. Déployer

### Automatiquement, avec GitHub Actions

Le workflow `.github/workflows/deploy.yml` s’exécute à chaque push sur `main`. Il relance les tests et s’arrête s’ils échouent, applique les nouvelles migrations de `d1/migrations/` à la base, publie le Worker, puis vérifie le site publié : l’API et la page d’administration doivent refuser une requête sans code, et seuls les fichiers de `public/` doivent être accessibles. Au premier déploiement, une famille pas encore enregistrée dans `/admin/` ou un secret `ADMIN_CODE` manquant donnent un simple avertissement dans le résumé du workflow.

1. Sur [dash.cloudflare.com](https://dash.cloudflare.com/profile/api-tokens), créez un jeton API à partir du modèle **Modifier Cloudflare Workers**, en vérifiant qu’il donne aussi **D1 : Modifier**, limité à votre compte.
2. Dans le dépôt GitHub, créez un environnement nommé `production`, limitez-le à la branche `main` (**Deployment branches**), puis ajoutez-y :
   - le secret `CLOUDFLARE_API_TOKEN` : ce jeton ;
   - la variable `CLOUDFLARE_ACCOUNT_ID` : l’identifiant du compte ;
   - la variable `D1_DATABASE_ID` : l’identifiant de la base. Il n’est pas versionné : chaque installation a sa propre base.
3. Poussez sur `main`, ou lancez le workflow depuis l’onglet **Actions**. Son résumé donne l’adresse du site.

### À la main

Ajoutez `"database_id": "<identifiant de la base>",` sous `"database_name"` dans `wrangler.jsonc`, sans le commiter, puis :

```bash
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
```

### Les adresses

`npx wrangler deploy` et le workflow donnent l’adresse du site, de la forme `https://petit-messager.<votre-sous-domaine>.workers.dev` :

- accueil : `https://petit-messager.<votre-sous-domaine>.workers.dev/`
- page d’envoi de chaque personne : `…/envoyer/?de=<clé>`, par exemple `?de=papa` ; l’accueil donne le lien de chacune ;
- iPad de l’enfant : `…/ipad/`

Un domaine personnel géré par Cloudflare peut s’y ajouter, depuis les paramètres du Worker dans le tableau de bord Cloudflare. Le code famille est mémorisé par adresse : en changeant d’adresse, il faut le ressaisir sur chaque appareil.

## 3. Installer sur les appareils

### La famille

Ouvrez `…/admin/` (lien **Administration** en bas de l’accueil) et entrez le code administrateur. Tant que la famille n’est pas enregistrée et que le code famille n’est pas choisi, les autres pages restent fermées. Sur cette page :

- **Enfant** : le prénom affiché sur l’iPad ;
- **Personnes qui écrivent** : un nom affiché et une couleur par personne, et si besoin son téléphone WhatsApp (voir plus bas). À l’enregistrement, chaque nouvelle personne reçoit une clé tirée de son nom (« Tata Élodie » → `tata-elodie`), qui forme l’adresse de sa page d’envoi, `…/envoyer/?de=tata-elodie`, à lui transmettre avec le bouton **Copier**. Cette clé ne change plus, même si le nom change : l’historique et les messages sauvegardés y sont rattachés ;
- **Archiver** retire une personne des pages, et l’empêche d’écrire ou de recevoir les messages de l’enfant, sans rien effacer ; **Restaurer** la rétablit telle quelle ;
- **Messages rapides** : les messages proposés en un toucher, chacun avec son son ;
- **Nuit** : les heures entre lesquelles l’iPad peut se mettre en veille ;
- **Code famille** : le code que tous les appareils demandent (12 caractères au moins, par exemple quatre ou cinq mots). Le changer oblige chaque appareil à saisir le nouveau.

Une modification s’applique dès l’enregistrement, sans redéploiement. L’iPad, lui, ne relit la famille qu’à l’ouverture de sa page : après avoir ajouté, renommé ou archivé une personne, ou changé les horaires de nuit, fermez puis rouvrez la page de l’iPad (ou balayez l’app vers le haut si elle est sur l’écran d’accueil). Un champ incorrect est signalé sous le champ, et rien n’est enregistré tant qu’il reste une erreur.

### Les appareils

Ouvrez chaque adresse dans Safari et entrez le code famille. Sur l’iPad, le même bouton autorise le carillon. Ajoutez ensuite la page à l’écran d’accueil.

Avant chaque envoi, la personne choisit **Doux**, **Carillon**, **Pop**, **Urgent** ou **Pas de son**. Le choix préféré reste mémorisé sur son téléphone. Un message rapide ou sauvegardé présélectionne son propre son, modifiable avant l’envoi ; une fois le message parti, le choix préféré revient. L’iPad joue automatiquement le son associé au nouveau message ; son bouton **Tester** rejoue le son du dernier message, ou le carillon si ce message est sans son. Avec **Pas de son**, le bouton **Écouter** disparaît et le message arrive en silence.

Pour attirer davantage l’attention de l’enfant, cochez **Faire clignoter l’écran** avant l’envoi : le fond de l’iPad clignote jusqu’à ce qu’il réponde. La case se décoche après chaque envoi.

L’enfant répond **J’ai compris**, **Oui**, **Non** ou **OK** ; la réponse s’affiche sur le téléphone qui a envoyé le message. Dix secondes après sa réponse, l’iPad revient à « En attente d’un message… ». S’il touche **✏️ Écrire** entre-temps, l’écran d’attente revient dès qu’il ferme la fenêtre.

Le bouton **☆ Sauvegarder ce message** garde le texte et son son dans **Mes messages**, au-dessus des messages rapides. Chaque personne retrouve uniquement ses propres messages, même en changeant de téléphone. Un toucher remplit le message ; la croix le supprime.

Tout en bas, **Historique** liste les messages envoyés par la personne, du plus récent au plus ancien, avec leur son, le clignotement éventuel, la date et l’heure. Ceux auxquels l’enfant a répondu sont sur fond vert, avec sa réponse. Le bouton **Supprimer l’historique** vide toute la liste ; l’iPad continue d’afficher le dernier message. Seuls les 30 derniers messages, toutes personnes confondues, sont conservés.

L’enfant peut aussi écrire : le bouton **✏️ Écrire** de l’iPad ouvre une fenêtre où il choisit d’abord à qui il écrit (un bouton par personne déclarée, celui choisi est coché), puis tape son message, auquel il peut ajouter des smileys, et touche **Envoyer**. Le message s’affiche sur la page d’envoi de la destinataire seulement, sous les messages rapides (les 30 derniers messages de l’enfant, toutes destinataires confondues, sont conservés).

### Recevoir un message WhatsApp quand l’enfant écrit

Les messages WhatsApp passent par [CallMeBot](https://www.callmebot.com/blog/free-api-whatsapp-messages/), un service gratuit réservé à un usage personnel : chaque téléphone reçoit les messages sur son propre numéro, avec sa propre clé. Sur chaque téléphone :

1. enregistrez le numéro du bot, **+34 644 21 78 06**, dans les contacts ;
2. envoyez-lui sur WhatsApp : `I allow callmebot to send me messages` ;
3. notez la clé (`APIKEY`) qu’il renvoie ; sans réponse sous deux minutes, réessayez 24 heures plus tard ;
4. dans la page d’administration, saisissez pour cette personne le numéro (au format international, par exemple `+33612345678`, sans le 0 initial) et la clé, puis enregistrez.

La clé n’est plus jamais réaffichée : la page indique seulement « clé enregistrée ». Pour la remplacer, saisissez la nouvelle ; pour arrêter les messages WhatsApp, videz le numéro et touchez **Effacer la clé**.

Chaque message de l’enfant part alors sur WhatsApp, vers la seule destinataire choisie, sous la forme « <prénom de l’enfant> a écrit : … », suivie d’un lien **Répondre** vers la page d’envoi de la destinataire. Sans numéro déclaré pour elle, rien n’est envoyé et les messages restent consultables sur la page d’envoi. CallMeBot est un service tiers non officiel : le texte transite par ses serveurs, et le service peut changer ses conditions ou s’interrompre.

### Garder l’iPad allumé le jour

L’iPad reste allumé hors des horaires `night` de la famille (de 9 h 00 à 21 h 00 par défaut) et se met en veille la nuit. Réglez **Réglages → Luminosité et affichage → Verrouillage automatique** sur **2 minutes**, pas sur **Jamais** : le jour, la page empêche la mise en veille dès qu’on a touché l’écran une fois depuis son ouverture ou depuis le déverrouillage du matin (iOS refuse de lancer seul la vidéo qui la tient éveillée) ; à l’heure du coucher, elle cesse de le faire et l’iPad se verrouille après ce délai. Le matin, déverrouillez l’iPad. L’Accès guidé, d’après ses propres réglages, met l’iPad en veille au bout de 20 minutes même avec son verrouillage désactivé : laissez-le désactivé. Gardez l’iPad branché avec un câble et un chargeur en bon état.

### Mettre à jour une installation qui utilisait le secret FAMILY

Avant la page d’administration, la famille, les téléphones WhatsApp et le code famille étaient les secrets `FAMILY`, `WHATSAPP` et `FAMILY_CODE`. Au premier démarrage de la nouvelle version, le Worker les reprend une seule fois en base : les appareils continuent de fonctionner avec le même code. Ensuite :

1. enregistrez le code administrateur : `npx wrangler secret put ADMIN_CODE` ;
2. ouvrez `…/admin/` et vérifiez la famille reprise, téléphones WhatsApp compris ;
3. supprimez les anciens secrets, désormais ignorés : `npx wrangler secret delete FAMILY`, puis `WHATSAPP` et `FAMILY_CODE`.

## 4. Base de données

Le schéma est dans `d1/migrations/`. Wrangler enregistre dans la base le nom des migrations appliquées et ne rejoue que les nouvelles. Il ne vérifie pas leur contenu : ne modifiez jamais une migration déjà appliquée, ajoutez-en une nouvelle. Une migration est appliquée avant la publication du nouveau code, pendant que l’ancien tourne encore : elle doit donc être **additive**, et ne supprimer que ce que la version en ligne n’utilise plus.

## Tester en local

Avec Docker installé, lancez depuis ce dossier :

```bash
scripts/dev.sh
```

Le script démarre le Worker dans un conteneur (`wrangler dev`, avec une base D1 locale), attend que le site réponde, puis ouvre `http://localhost:8765/envoyer/?de=papa` et `http://localhost:8765/ipad/` dans le navigateur. Le code famille est `test`, le code administrateur `admin-test`, et la famille fictive (Léo, Papa et Mamie) est reprise au premier démarrage depuis `docker/worker.env`. Les fichiers du dépôt sont lus directement : une modification est visible après un simple rechargement de la page.

Si le port 8765 est déjà pris, choisissez-en un autre : `MESSAGER_PORT=9000 scripts/dev.sh`.

Pour tester l’envoi WhatsApp, passez votre numéro et votre clé CallMeBot : `WHATSAPP_PHONE=+33612345678 WHATSAPP_APIKEY=votre-cle scripts/dev.sh`. Ce numéro reçoit alors les messages adressés à Papa comme à Mamie.

- arrêter : `docker compose down`
- repartir d’une base vide, par exemple après une modification de `d1/migrations/` : `docker compose down -v`, puis relancer

## Tests automatiques

```bash
scripts/test.sh
```

Le script appelle l’API (`tests/api_test.php`) et l’API d’administration (`tests/admin_test.php`) sur une base neuve, rejoue une installation neuve configurée depuis l’administration (`tests/setup_test.php`, sur un second Worker sans famille) et la reprise d’une ancienne installation (`tests/legacy_test.php`), contrôle la vérification du site publié (`tests/deploy_check.php`), puis vérifie que le site ne sert que les pages et les sons de `public/` (`tests/assets_test.php`). Il tourne dans un projet Docker distinct : les données de `scripts/dev.sh` ne sont pas touchées, et aucun WhatsApp ne part. Il utilise le port 8766, modifiable avec `MESSAGER_TEST_PORT`.

Le workflow GitHub Actions `Tests` lance ce script sur chaque pull request et chaque push sur `main`. Pour bloquer un merge tant qu’il n’est pas vert, exigez le check `api` du workflow `Tests` dans la protection de la branche `main` ; dans tous les cas, le déploiement relance ces tests et ne part pas en production s’ils échouent.

## Vérification rapide

Envoyez un message depuis une page d’envoi. Il doit apparaître sur l’iPad en moins de trois secondes. Touchez **J’ai compris** : le téléphone doit afficher la confirmation quelques secondes plus tard.

## Licence

[MIT](LICENSE). L’écran de l’iPad intègre [NoSleep.js](https://github.com/richtr/NoSleep.js) 0.12.0, de Rich Tibbett, lui aussi sous licence MIT.
