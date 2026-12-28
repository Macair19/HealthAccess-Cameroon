# HealthAccess Cameroon — Yaoundé

Application web SIG d'analyse de la proximité géographique potentielle des structures de soins à Yaoundé.

## Lancement local

```bash
npm install
npm run dev
```

Ouvrir l'URL affichée par Vite dans le terminal.

## Production

```bash
npm run build
npm run preview
```

Le dossier `dist/` contient la version de production.

## Fonctionnalités

- Carte interactive OpenLayers.
- Arrondissements et établissements de santé.
- Filtrage par catégorie.
- Carte choroplèthe par indicateur territorial.
- Diagnostic et classement comparatif des arrondissements.
- Graphiques Chart.js.
- Recherche d'établissements par nom, catégorie ou arrondissement.
- Fonds de carte OpenStreetMap, HOT et OpenTopoMap.
- Impression du diagnostic via la boîte de dialogue du navigateur (choisir « Enregistrer au format PDF »).
- Sources et limites méthodologiques intégrées à l'interface.

## Sources et méthode

- Limites administratives : OCHA COD-AB / HDX.
- Établissements : HOTOSM / OpenStreetMap.
- Population : WorldPop, estimation 2025, raster de résolution nominale 100 m.
- Proximité : distance euclidienne entre les centroïdes des cellules de population et la structure de soins la plus proche, calculée en projection métrique dans QGIS.

Les distances sont des distances à vol d'oiseau, pas des temps de trajet. Elles ne décrivent pas la capacité, la disponibilité, le coût, la qualité ni l'accessibilité réelle des services. Les données OSM/HOTOSM sont collaboratives et peuvent être incomplètes ou mal catégorisées. Les indicateurs doivent être interprétés comme des estimations exploratoires.

## Publication GitHub / hébergement

Ne pas publier de clés API, mots de passe ou données personnelles. Pour GitHub Pages, configurer Vite avec le bon `base` correspondant au nom du dépôt avant le build. Le projet peut également être déployé sur Netlify ou Vercel en utilisant `npm run build` et le dossier `dist`.

## Licence et attribution

Respecter les licences et conditions de chaque source. OSM est soumis à ODbL et requiert l'attribution OpenStreetMap. WorldPop est fourni sous CC BY 4.0 selon la page de données utilisée. Vérifier les notices de licence des jeux de données HDX/HOTOSM avant redistribution.
