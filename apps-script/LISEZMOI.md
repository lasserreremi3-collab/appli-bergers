# Installer la synchro rapide

À faire une seule fois, sur un **ordinateur**, connecté avec la **Gmail des Bergers**. Compter une dizaine de minutes.

1. Ouvrir https://script.google.com et ouvrir le projet **Contrats Bergers** (celui qui range déjà les PDF). S'il n'existe pas : **Nouveau projet**.
2. Ouvrir `Code.gs`, tout effacer, et coller tout le contenu du fichier `Code.gs` fourni. Les contrats et convocations sont compris dedans.
3. Roue dentée **Paramètres du projet** : cocher « Afficher le fichier manifeste appsscript.json ». Revenir à l'éditeur, ouvrir `appsscript.json` et tout remplacer par le fichier fourni. Enregistrer (💾).
4. En haut, choisir la fonction **installer**, puis **Exécuter**. Google demande l'autorisation : choisir la Gmail des Bergers, « Paramètres avancés », « Accéder à… », puis tout **Autoriser**. En bas doit s'afficher « Installé ».
5. **Déployer** › **Nouveau déploiement** › roue dentée › **Application Web**. « Exécuter en tant que » : **Moi**. « Qui a accès » : **Tout le monde**. Puis **Déployer**.
6. Ouvrir l'adresse affichée, celle qui finit par `/exec`. La page doit dire « C'est bon ».

La synchro rapide prend la main dans les 5 minutes. Dans l'appli, **Mon profil** › **⚡ Synchro rapide** dit ce qui passe par elle.

« Tout le monde » permet seulement d'appeler le script : il vérifie que la personne est connectée à l'appli avec un compte actif, et ne renvoie aucune donnée.

## Si « encore par la synchro de secours » s'affiche
La Gmail des Bergers n'a pas le droit de modifier l'agenda ou le fichier concerné. Le partager avec elle (« Éditeur » pour un fichier, « Apporter des modifications aux événements » pour un agenda), puis relancer **installer** et rouvrir l'adresse. En attendant, GitHub continue de s'en occuper toutes les 5 minutes.

## Arrêter
Exécuter **desinstaller**. GitHub reprend tout dans l'heure. Il reprend aussi tout seul si la synchro rapide ne donne plus de nouvelles pendant environ 2 heures.
Les PDF des contrats et convocations, eux, ne sont faits que par ce script.

## Mettre à jour le code
Coller le nouveau `Code.gs`, enregistrer, puis **Déployer** › **Gérer les déploiements** › ✏️ › Version : **Nouvelle version** › **Déployer**. L'adresse reste la même.

## Temps utilisé
Google donne 90 minutes et 20 000 adresses ouvertes par jour. Le document `config/synchroMesures` garde les chiffres du jour et de la veille (`declencheurs`, en millisecondes, et `adresses`), avec le détail par tâche. Le journal « Synchro de secours » de GitHub les affiche aussi.
