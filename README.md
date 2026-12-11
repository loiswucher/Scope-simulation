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
- **Appairage par un code à 4 chiffres** affiché sur la tablette ; les deux appareils n'ont pas besoin d'être sur le même Wi‑Fi.
- Application web installable (PWA), sans compte et sans publicité.

## Fonctionnement

```
Téléphone (pilote) ──► Azure Web PubSub ◄── Tablette (scope)
        └── /api/negotiate (Azure Functions) délivre un accès limité à la salle « NNNN »
```

- `app/` : le site statique (HTML, CSS, JavaScript sans étape de compilation).
- `api/` : une seule fonction Azure (`negotiate`) qui remet à chaque appareil un jeton limité à sa salle.
- `tests/` : tests unitaires (Node.js).

Le pilote est la source de vérité. La tablette génère elle-même les courbes.

## Essayer sans rien déployer

Servez le dossier `app/` avec n'importe quel serveur de fichiers statiques, puis ouvrez dans **deux onglets du même navigateur** :

- `scope.html?local=1` (la tablette)
- `pilot.html?local=1` (le pilote)

Le mode essai relie les deux onglets sans Azure.

## Déploiement (Azure, niveau gratuit)

1. **Fork ou copie** de ce dépôt dans votre compte GitHub.
2. Dans le [portail Azure](https://portal.azure.com), créez un **Web PubSub Service** (niveau *Free*), puis copiez sa **Connection string** (menu *Keys*).
3. Créez une **Static Web App** (plan *Free*) reliée à votre dépôt GitHub : *App location* = `app`, *Api location* = `api`, *Output location* = vide.
4. Dans la Static Web App, menu *Environment variables*, ajoutez `WEBPUBSUB_CONNECTION_STRING` avec la chaîne copiée.
5. Ouvrez `https://<votre-site>.azurestaticapps.net/scope.html` sur la tablette, puis `.../pilot.html` sur le téléphone.

Limites du niveau gratuit de Web PubSub : 20 connexions simultanées (soit environ 10 salles à la fois) et 20 000 messages sortants par jour.

## Sécurité

Le code à 4 chiffres est le seul secret : il convient à un usage de formation, pas à un usage sensible. Toute personne connaissant l'adresse du site et devinant un code peut piloter la salle correspondante. Pour restreindre l'accès, protégez le site avec l'authentification de Static Web Apps.

## Développement

```
node --test tests/logic.test.js
cd api && npm install && cd .. && node --test tests/api.test.js
```

## Licence

À définir par l'auteur du dépôt (voir le fichier `LICENSE` s'il est présent).
