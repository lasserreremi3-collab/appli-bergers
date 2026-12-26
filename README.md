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
- GitHub Actions (`sync-agenda.yml`) lance toutes les 5 minutes les synchros listées dans `scripts/boucle.txt`. Tests : `npm run test:sync`.
- `apps-script/Code.gs`, sur la Gmail des Bergers, range seulement les PDF (contrats, convocations) et la participation dans le Drive (voir `apps-script/LISEZMOI.md`).
