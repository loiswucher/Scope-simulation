# Scope de simulation

Un moniteur de signes vitaux **pour la formation et la simulation** : une tablette affiche le scope (courbes, constantes, alarmes, heure), un téléphone le pilote en direct.

> ⚠️ Outil de simulation pédagogique. Les valeurs sont fictives et ne doivent jamais servir à la prise en charge d'un vrai patient. Aucune donnée de patient n'est saisie ni transmise : seuls des ordres d'affichage circulent entre les deux appareils.

## Fonctionnalités

- **Scope (tablette)** : ECG, pléthysmographie et respiration générés localement ; FC, SpO₂, PA (systolique, diastolique, moyenne), FR, T°, glycémie (g/L) ; nom du patient ; heure et date.
- **Pilote (téléphone)** : modification des valeurs (− / +, saisie directe), masquage de chaque paramètre, rythmes (sinusal, FA, TV, FV, asystolie), durée de transition réglable de 2 à 30 s (les valeurs évoluent progressivement).
- **Alarmes** à seuils réglables depuis la tablette comme depuis le téléphone, avec pause de 2 minutes.
- **Profils patient** adulte, enfant et nourrisson, avec valeurs normales et seuils adaptés.
- **8 scénarios fournis** (détresse respiratoire, choc hémorragique, hypoglycémie, malaise vagal, sepsis, arrêt cardiaque en FV, bradycardie du nourrisson, retour à la normale) et un **éditeur de scénarios** avec import/export JSON.
- **5 habillages** inspirés des familles de moniteurs usuels (sans marque ni logo) : hospitalier, réanimation, transport, défibrillateur, mode clair.
- **Appairage par un code à 4 chiffres** affiché sur la tablette ; les deux appareils n'ont pas besoin d'être sur le même Wi‑Fi. Fonctionne avec **GitHub Pages seul** (liaison directe) ou avec Azure.
- Application web installable (PWA), sans compte et sans publicité.

## Fonctionnement

L'application est un site statique (`app/`), sans étape de compilation. La tablette et le téléphone communiquent de deux façons possibles, choisies automatiquement :

| Mode | Quand | Ce qu'il faut |
|---|---|---|
| **Liaison directe** (WebRTC, PeerJS) | Hébergement sans API : **GitHub Pages**, par exemple | Rien d'autre que ce dépôt |
| **Azure Web PubSub** | Site déployé avec le dossier `api/` (Azure Static Web Apps) | Un compte Azure |

- `app/` : le site (HTML, CSS, JavaScript). `app/js/config.js` règle le mode de liaison.
- `app/vendor/` : la bibliothèque PeerJS (licence MIT), incluse pour ne dépendre d'aucun CDN.
- `api/` : (facultatif) une fonction Azure `negotiate` qui remet à chaque appareil un jeton limité à sa salle.
- `tests/` : tests unitaires (Node.js).

Le pilote est la source de vérité. La tablette génère elle-même les courbes.

## Essayer sans rien déployer

Servez le dossier `app/` avec n'importe quel serveur de fichiers statiques, puis ouvrez dans **deux onglets du même navigateur** :

- `scope.html?local=1` (la tablette)
- `pilot.html?local=1` (le pilote)

Le mode essai relie les deux onglets sans aucun service externe.

## Utiliser avec GitHub seul (GitHub Pages)

1. Dans votre dépôt : **Settings > Pages > Build and deployment > Source : GitHub Actions**.
2. Le fichier `.github/workflows/pages.yml` publie alors le dossier `app/` à chaque modification (onglet *Actions* pour suivre, 1 à 2 minutes).
3. Le site est disponible à l'adresse `https://<votre-compte>.github.io/<nom-du-depot>/`.
4. Ouvrez `scope.html` sur la tablette (un code à 4 chiffres s'affiche), puis `pilot.html` sur le téléphone et saisissez le code. Les deux appareils n'ont pas besoin d'être sur le même Wi‑Fi.

**À savoir sur la liaison directe.**
- Les ordres circulent directement d'un appareil à l'autre. Un service public gratuit de PeerJS (`0.peerjs.com`) sert uniquement à les mettre en relation : il voit les adresses IP et un identifiant de la forme `scopesim-v1-NNNN`, jamais le contenu des échanges.
- Sur certains réseaux très verrouillés (Wi‑Fi d'établissement, certains opérateurs mobiles), la liaison directe peut échouer. Sur le même Wi‑Fi, ou avec le partage de connexion du téléphone, elle fonctionne très bien.
- Si le code choisi par une tablette est déjà utilisé par une autre tablette sur le service public, elle en prend automatiquement un nouveau.
- Pour ne pas dépendre du service public, vous pouvez héberger votre propre serveur [PeerJS](https://github.com/peers/peerjs-server) et l'indiquer dans `app/js/config.js` (clé `peer`).

## Déploiement avec Azure (option)

Utile pour les réseaux qui bloquent la liaison directe, ou pour une organisation qui souhaite tout garder dans son abonnement.

1. **Fork ou copie** de ce dépôt dans votre compte GitHub.
2. Dans le [portail Azure](https://portal.azure.com), créez un **Web PubSub Service** (niveau *Free*), puis copiez sa **Connection string** (menu *Keys*).
3. Créez une **Static Web App** (plan *Free*) reliée à votre dépôt GitHub : *App location* = `app`, *Api location* = `api`, *Output location* = vide.
4. Dans la Static Web App, menu *Environment variables*, ajoutez `WEBPUBSUB_CONNECTION_STRING` avec la chaîne copiée.
5. Ouvrez `https://<votre-site>.azurestaticapps.net/scope.html` sur la tablette, puis `.../pilot.html` sur le téléphone.

Dès que le site fournit `/api/negotiate`, l'application utilise Azure automatiquement. Pour forcer un mode, modifiez `transport` dans `app/js/config.js` (`'p2p'` ou `'azure'`).

Limites du niveau gratuit de Web PubSub : 20 connexions simultanées (soit environ 10 salles à la fois) et 20 000 messages sortants par jour.

## Sécurité

Le code à 4 chiffres est le seul secret : il convient à un usage de formation, pas à un usage sensible. Toute personne connaissant l'adresse du site et devinant un code peut piloter la tablette correspondante tant qu'elle est allumée. Avec Azure, vous pouvez en plus restreindre l'accès au site par l'authentification de Static Web Apps.

## Développement

```
node --test tests/logic.test.js
cd api && npm install && cd .. && node --test tests/api.test.js
```

## Licence

À définir par l'auteur du dépôt (voir le fichier `LICENSE` s'il est présent).
