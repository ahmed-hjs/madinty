# Choix techniques : graphiques et carte de concentration

## Paragraphe pour le rapport final

Le dossier de conception prévoyait Chart.js (via ng2-charts) pour les graphiques et le plugin leaflet.heat pour la carte de concentration. À l'implémentation, nous avons préféré des solutions sans dépendance supplémentaire. Les graphiques des tableaux de bord et de la page « Indicateurs » sont des **barres en CSS** : une barre est un élément HTML dont la largeur est proportionnelle à la valeur. Ce choix n'ajoute aucune bibliothèque et allège le bundle. Le thème clair et le thème sombre fonctionnent nativement, car les couleurs viennent des variables CSS de l'application. Les libellés et les valeurs sont du texte réel, lisible par les lecteurs d'écran ; un tableau masqué visuellement reprend chaque graphique pour les technologies d'assistance. Nos besoins restent simples : comparer quelques mois, quelques catégories et quelques zones. Pour la carte de concentration (F-15), nous avons remplacé leaflet.heat par des **cercles Leaflet semi-transparents et proportionnels** au nombre de signalements. Le plugin est peu maintenu et n'a pas de types TypeScript officiels, et le volume de notre territoire pilote (quelques dizaines de signalements) ne justifie pas une interpolation de densité. Les cercles gardent aussi les couleurs déjà utilisées pour les statuts sur la carte d'accueil. Une seule fonction (`shared/map/concentration.ts`) sert à la fois la carte d'accueil et la page Indicateurs, où Leaflet n'est chargé qu'à l'ouverture de la page.

Ces choix ont des limites. Les graphiques CSS sont moins interactifs : pas d'infobulle au survol, pas de zoom, pas d'animation, pas de courbe ni de graphique combiné. Les cercles ne donnent pas une densité continue : quand beaucoup de points se superposent, la lecture devient approximative et dépend du niveau de zoom. Nous changerions d'outil dans trois cas : au-delà d'environ **1 000 signalements affichés** simultanément sur la carte (passage à leaflet.heat ou à un regroupement en grappes de type markercluster), si l'on a besoin de **séries temporelles longues ou de graphiques croisés**, ou si l'on doit fournir des **graphiques interactifs et exportables** (passage à Chart.js).

## Où se trouve le code

| Élément | Fichier |
|---|---|
| Barres CSS partagées (`.pg-bars`, `.pg-bar`, légende) | `frontend/src/app/shared/styles/_ui.scss` |
| Équivalent textuel accessible (`.visually-hidden`) | idem |
| Cercles de concentration (accueil + indicateurs) | `frontend/src/app/shared/map/concentration.ts` |
| Chargement à la demande de Leaflet (indicateurs) | `frontend/src/app/features/organisme/indicateurs.component.ts` (`import('leaflet')`) |
| Agrégation des points côté serveur (cellules ≈ 500 m, sans donnée personnelle) | `backend/src/routes/organisme.js` (`GET /indicators`) |
