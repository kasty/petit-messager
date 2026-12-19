# Changelog

Toutes les évolutions notables de ce projet sont consignées ici, au format [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/).

## [Non publié]

### Ajouté

- Première version publique. Des proches envoient depuis leur téléphone des messages qui s’affichent en grand sur l’iPad d’un enfant, avec un son (doux, carillon, pop, urgent ou aucun) et, au choix, un clignotement de l’écran ; l’enfant répond « J’ai compris » ou leur écrit, et la personne concernée peut être prévenue par WhatsApp (CallMeBot).
- Page d’envoi par personne (`envoyer/?de=<clé>`) : messages rapides, messages sauvegardés, accusé de lecture, historique effaçable.
- Écran de l’iPad compatible avec les vieux appareils (testé sous iOS 12) : reste allumé le jour grâce à NoSleep.js, peut se mettre en veille la nuit.
- Famille déclarée dans un JSON (secret `FAMILY`, modèle `family.example.json`), accès protégé par un code famille.
- Hébergement sur l’offre gratuite de Cloudflare (Worker et base D1), déploiement par GitHub Actions avec tests et vérification du site publié.
- Licence MIT.
