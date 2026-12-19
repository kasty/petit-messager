# Changelog

Toutes les évolutions notables de ce projet sont consignées ici, au format [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/).

## [Non publié]

### Ajouté

- Page d’administration (`/admin/`), protégée par un code administrateur : prénom de l’enfant, personnes qui écrivent (nom, couleur, WhatsApp, archivage), messages rapides, horaires de nuit et code famille se règlent depuis le site, sans ligne de commande. La famille passe en base ; une installation qui utilisait les secrets `FAMILY`, `WHATSAPP` et `FAMILY_CODE` les voit repris automatiquement.
- Première version publique. Des proches envoient depuis leur téléphone des messages qui s’affichent en grand sur l’iPad d’un enfant, avec un son (doux, carillon, pop, urgent ou aucun) et, au choix, un clignotement de l’écran ; l’enfant répond « J’ai compris » ou leur écrit, et la personne concernée peut être prévenue par WhatsApp (CallMeBot).
- Page d’envoi par personne (`envoyer/?de=<clé>`) : messages rapides, messages sauvegardés, accusé de lecture, historique effaçable.
- Écran de l’iPad compatible avec les vieux appareils (testé sous iOS 12) : reste allumé le jour grâce à NoSleep.js, peut se mettre en veille la nuit.
- Accès protégé par un code famille.
- Hébergement sur l’offre gratuite de Cloudflare (Worker et base D1), déploiement par GitHub Actions avec tests et vérification du site publié.
- Licence MIT.
