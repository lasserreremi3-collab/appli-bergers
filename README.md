# Appli des Bergers du Seignanx

Application web (installable sur téléphone) pour gérer les sorties, les entraînements, les événements et le bureau de l'association.
Hébergée sur Firebase (Hosting + Authentication Google + Firestore).

## Fonctionnement
- Connexion avec un compte Google. La première fois, une **demande d'accès** est créée.
- La **présidente** (ou la Gmail des Bergers, administratrice) valide la demande et attribue un ou plusieurs rôles :
  Présidente, Vice-président, Secrétaire, Trésorière, Danseur échasses, Danseuse au sol, Membre.
- **Agenda** : sorties, entraînements, événements. Le bureau les crée ; les danseurs répondent présent / peut-être / absent ; tout le monde peut s'inscrire aux coups de main.
- **Bureau** : pôles Présidence, Secrétariat, Trésorerie, Projets et partenaires (liens vers les documents du Drive), réunions avec « Je viens », cotisations gérées par la trésorière.
- Les droits sont imposés par `firestore.rules` (testées : `npm run test:rules`).

## Configuration
1. `src/config.js` : configuration Firebase du projet + adresse de la Gmail des Bergers.
2. `firestore.rules` : la même adresse dans `ownerEmail()`.
3. `.firebaserc` : l'identifiant du projet Firebase.

## Commandes
- `npm install`
- `npm run dev` : essai en local
- `npm run test:rules` : tests des règles de sécurité (émulateur)
- `npm run deploy` : construction et mise en ligne (`firebase login` au préalable)

## Synchro
- **Synchro rapide** : `apps-script/Code.gs`, installé sur la Gmail des Bergers (voir `apps-script/LISEZMOI.md`). Fabriqué à partir de `scripts/` par `npm run build:synchro`, à relancer après chaque changement d'une synchro, puis à recoller dans Apps Script.
- **Secours** : `scripts/tour.mjs` sur GitHub Actions, qui fait seulement ce que la synchro rapide ne fait pas.
- Tests : `npm run test:sync` (version GitHub) et `npm run test:synchro` (mêmes tests sur la version Google).
