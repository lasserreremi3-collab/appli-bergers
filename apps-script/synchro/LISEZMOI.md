# Synchro presque instantanée de la trésorerie (essai)

À faire une seule fois, sur un **ordinateur**, connecté avec la **Gmail des Bergers**.

## Installer
1. Ouvrir https://script.google.com, puis **Nouveau projet**. Le nommer « Synchro Bergers » (ne pas toucher au projet « Contrats Bergers »).
2. Effacer le contenu de `Code.gs` et coller tout le fichier `synchro.gs`.
3. Roue dentée **Paramètres du projet** : cocher « Afficher le fichier manifeste appsscript.json ».
4. Revenir à l'éditeur, ouvrir `appsscript.json` et tout remplacer par le fichier `appsscript.json` d'ici. Enregistrer (💾).
5. En haut, choisir la fonction **installer**, puis **Exécuter**. Google demande l'autorisation : choisir la Gmail des Bergers, « Paramètres avancés », « Accéder à Synchro Bergers », puis **Autoriser**.
6. **Déployer** › **Nouveau déploiement** › type **Application Web**. « Exécuter en tant que » : **Moi**. « Qui a accès » : **Tout le monde**. Puis **Déployer**.
7. Ouvrir une fois l'adresse affichée (elle finit par `/exec`). La page doit dire « C'est bon ».

« Tout le monde » permet seulement de frapper à la porte : le script vérifie que la personne est connectée à l'appli avec un compte actif, et ne renvoie aucune donnée.

## Vérifier
- Dans l'appli, Trésorerie : le texte dit « en quelques secondes » et le bouton « 🔔 Tester une notification sur mon téléphone » apparaît (présidence).
- Ajouter une opération dans l'appli et regarder le fichier. Modifier une case du fichier et regarder l'appli.

## Arrêter
Exécuter la fonction **desinstaller**. La synchro GitHub reprend la trésorerie dans les 5 minutes.
Elle reprend aussi toute seule si le script échoue, ou s'il ne donne plus de nouvelles pendant 75 minutes.

## Changer le code plus tard
Coller le nouveau `synchro.gs`, enregistrer, puis **Déployer** › **Gérer les déploiements** › ✏️ › Version : **Nouvelle version** › **Déployer**. L'adresse reste la même.

## Mesures
Le document `tresorerie/relais` garde, dans `mesures`, le temps utilisé dans la journée (`msDeclencheurs`, à comparer aux 90 minutes de Google), la veille, et le délai de la dernière écriture.
