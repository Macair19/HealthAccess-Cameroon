import 'ol/ol.css';
import './style.css';
import Chart from 'chart.js/auto';

import Map from 'ol/Map.js';
import View from 'ol/View.js';
import Overlay from 'ol/Overlay.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import OSM from 'ol/source/OSM.js';
import VectorSource from 'ol/source/Vector.js';
import GeoJSON from 'ol/format/GeoJSON.js';
import { fromLonLat } from 'ol/proj.js';
import { Style, Fill, Stroke, Circle as CircleStyle } from 'ol/style.js';

const categoryLabels = {
  hospital: 'Hôpitaux',
  clinic: 'Cliniques',
  doctors: 'Médecins',
  dentist: 'Dentistes',
  pharmacy: 'Pharmacies',
  other: 'Autres'
};

const categoryColors = {
  hospital: '#7c3aed',
  clinic: '#dc2626',
  doctors: '#2563eb',
  dentist: '#0891b2',
  pharmacy: '#16a34a',
  other: '#64748b'
};

const enabledCategories = new Set(Object.keys(categoryLabels));
const layers = {};

let healthSource;
let arrondissementSource;
let selectedArrondissement = null;
let globalExtent;

let categoryChart;
let territoryChart;
let distanceChart;
let rankingChart;

const baseLayers = {
  osm: new TileLayer({
    source: new OSM(),
    visible: true
  }),
  humanitarian: new TileLayer({
    source: new OSM({
      url: 'https://{a-c}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
      attributions: '&copy; OpenStreetMap contributors, HOT'
    }),
    visible: false
  }),
  topo: new TileLayer({
    source: new OSM({
      url: 'https://{a-c}.tile.opentopomap.org/{z}/{x}/{y}.png',
      attributions: '&copy; OpenStreetMap contributors, OpenTopoMap'
    }),
    visible: false
  })
};

const map = new Map({
  target: 'map',
  layers: [baseLayers.osm, baseLayers.humanitarian, baseLayers.topo],
  view: new View({
    center: fromLonLat([11.5021, 3.8480]),
    zoom: 12
  })
});

const popupElement = document.getElementById('map-popup');
const popupContent = document.getElementById('popup-content');

const popup = new Overlay({
  element: popupElement,
  positioning: 'bottom-center',
  offset: [0, -12],
  stopEvent: true
});

map.addOverlay(popup);

document.getElementById('popup-close').addEventListener('click', () => {
  popup.setPosition(undefined);
});

function getValue(properties, names) {
  for (const name of names) {
    const value = properties[name];
    if (value !== undefined && value !== null && value !== '') {
      return value;
    }
  }
  return null;
}

function getNumber(properties, names) {
  const value = getValue(properties, names);
  if (value === null) return null;

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatNumber(value, decimals = 0) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return 'Non renseigné';
  }

  return Number(value).toLocaleString('fr-FR', {
    maximumFractionDigits: decimals
  });
}

function formatPercent(value) {
  return value === null ? 'Non renseigné' : `${formatNumber(value, 1)} %`;
}

function getCategory(feature) {
  const amenity = String(feature.get('amenity') ?? '').toLowerCase().trim();
  return Object.hasOwn(categoryLabels, amenity) ? amenity : 'other';
}

function arrondissementName(feature) {
  const properties = feature.getProperties();

  return getValue(properties, [
    'adm3_name',
    'adm3_ref_name1',
    'name',
    'admin3Name'
  ]) || 'Arrondissement';
}

function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const choroplethIndicators = {
  none: { label: 'Aucune coloration', field: null, unit: '', higherIsWorse: false },
  density: { label: 'Structures de soins / 100 000 hab.', field: 'care_facilities_per_100k', unit: '', higherIsWorse: false },
  over3: { label: 'Population à plus de 3 km (%)', field: 'pct_pop_over_3km', unit: '%', higherIsWorse: true },
  over5: { label: 'Population à plus de 5 km (%)', field: 'pct_pop_over_5km', unit: '%', higherIsWorse: true }
};

let activeChoropleth = 'none';
let choroplethBreaks = null;
const choroplethColors = ['#d73027', '#fc8d59', '#fee08b', '#1a9850'];
const proximityColors = ['#1a9850', '#fee08b', '#fc8d59', '#d73027'];

function getChoroplethValues() {
  const indicator = choroplethIndicators[activeChoropleth];
  if (!indicator?.field || !arrondissementSource) return [];
  return arrondissementSource.getFeatures()
    .map(feature => getNumber(feature.getProperties(), [indicator.field]))
    .filter(value => value !== null)
    .sort((a, b) => a - b);
}

function calculateChoroplethBreaks() {
  const values = getChoroplethValues();
  if (!values.length) {
    choroplethBreaks = null;
    return;
  }
  const min = values[0];
  const max = values[values.length - 1];
  if (min === max) {
    choroplethBreaks = [max, max, max, max];
    return;
  }
  choroplethBreaks = [1, 2, 3, 4].map(i => min + (max - min) * i / 4);
}

function getArrondissementStyle(feature) {
  const selected = feature === selectedArrondissement;
  const indicator = choroplethIndicators[activeChoropleth];
  let fillColor = 'rgba(37, 99, 235, 0.10)';

  if (indicator?.field && choroplethBreaks) {
    const value = getNumber(feature.getProperties(), [indicator.field]);
    if (value !== null) {
      const classIndex = choroplethBreaks.findIndex(limit => value <= limit);
      const index = classIndex === -1 ? 3 : classIndex;
      const palette = indicator.higherIsWorse ? proximityColors : choroplethColors;
      fillColor = palette[index];
    } else {
      fillColor = '#cbd5e1';
    }
  }

  return new Style({
    fill: new Fill({ color: selected ? withOpacity(fillColor, 0.78) : withOpacity(fillColor, 0.55) }),
    stroke: new Stroke({
      color: selected ? '#082f49' : '#ffffff',
      width: selected ? 4 : 1.5
    })
  });
}

function withOpacity(color, opacity) {
  if (color.startsWith('rgba')) return color;
  const hex = color.replace('#', '');
  const number = parseInt(hex, 16);
  const r = (number >> 16) & 255;
  const g = (number >> 8) & 255;
  const b = number & 255;
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

function createChoroplethControl() {
  const mapElement = document.getElementById('map');
  if (!mapElement) return;
  mapElement.style.position = 'relative';

  const panel = document.createElement('div');
  panel.id = 'choropleth-control';
  Object.assign(panel.style, {
    position: 'absolute', top: '12px', left: '12px', zIndex: '5',
    width: 'min(290px, calc(100% - 24px))', padding: '12px',
    background: 'rgba(255,255,255,0.97)', border: '1px solid #dbe2ea',
    borderRadius: '10px', boxShadow: '0 3px 14px rgba(15,23,42,0.16)',
    color: '#1e293b', font: '12px/1.4 system-ui, sans-serif'
  });

  const label = document.createElement('label');
  label.textContent = 'Colorer les arrondissements par';
  label.htmlFor = 'choropleth-indicator';
  label.style.display = 'block';
  label.style.fontWeight = '700';
  label.style.marginBottom = '6px';

  const select = document.createElement('select');
  select.id = 'choropleth-indicator';
  Object.entries(choroplethIndicators).forEach(([value, item]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = item.label;
    select.appendChild(option);
  });
  Object.assign(select.style, {
    width: '100%', padding: '7px 8px', border: '1px solid #cbd5e1',
    borderRadius: '6px', background: '#fff', color: '#0f172a'
  });

  const legend = document.createElement('div');
  legend.id = 'choropleth-legend';
  legend.style.marginTop = '9px';
  legend.style.display = 'grid';
  legend.style.gap = '4px';

  select.addEventListener('change', () => {
    activeChoropleth = select.value;
    calculateChoroplethBreaks();
    updateChoroplethLegend();
    if (layers.arrondissements) layers.arrondissements.changed();
  });

  panel.append(label, select, legend);
  mapElement.appendChild(panel);

  // Les commandes natives de zoom restent indépendantes du panneau
  // de coloration et sont positionnées en haut à droite de la carte.
  const positionZoomControls = () => {
    const zoomControls = mapElement.querySelector('.ol-zoom');
    if (!zoomControls) return;

    Object.assign(zoomControls.style, {
      position: 'absolute',
      top: '12px',
      bottom: 'auto',
      left: 'auto',
      right: '12px',
      zIndex: '6'
    });
  };

  // Conserver les boutons natifs OpenLayers, sans les intégrer au panneau.
  requestAnimationFrame(positionZoomControls);
  window.addEventListener('resize', positionZoomControls);

  updateChoroplethLegend();
  requestAnimationFrame(positionZoomControls);
}

function updateChoroplethLegend() {
  const legend = document.getElementById('choropleth-legend');
  if (!legend) return;
  legend.replaceChildren();
  const indicator = choroplethIndicators[activeChoropleth];
  if (!indicator.field) {
    legend.textContent = 'Affichage standard des limites administratives.';
    return;
  }
  calculateChoroplethBreaks();
  if (!choroplethBreaks) {
    legend.textContent = 'Aucune valeur disponible pour cet indicateur.';
    return;
  }
  const values = getChoroplethValues();
  const min = values[0];
  const max = values[values.length - 1];
  const palette = indicator.higherIsWorse ? proximityColors : choroplethColors;
  const lowerBounds = [min, ...choroplethBreaks.slice(0, 3)];
  for (let i = 0; i < 4; i++) {
    const line = document.createElement('div');
    line.style.display = 'flex';
    line.style.alignItems = 'center';
    line.style.gap = '7px';
    const swatch = document.createElement('span');
    Object.assign(swatch.style, {
      display: 'inline-block', width: '14px', height: '14px',
      borderRadius: '3px', background: palette[i], border: '1px solid #94a3b8', flex: '0 0 14px'
    });
    const text = document.createElement('span');
    const from = formatNumber(lowerBounds[i], 1);
    const to = formatNumber(choroplethBreaks[i], 1);
    text.textContent = `${from} – ${to}${indicator.unit}`;
    line.append(swatch, text);
    legend.appendChild(line);
  }
  const note = document.createElement('small');
  note.textContent = indicator.higherIsWorse
    ? 'Vert : situation plus favorable · Rouge : situation plus défavorable'
    : 'Rouge : densité faible · Vert : densité élevée';
  note.style.color = '#64748b';
  note.style.marginTop = '3px';
  legend.appendChild(note);

  // La hauteur de la légende peut changer selon l'indicateur choisi.
  requestAnimationFrame(() => {
    const mapElement = document.getElementById('map');
    const panel = document.getElementById('choropleth-control');
    const zoomControls = mapElement?.querySelector('.ol-zoom');

    if (panel && zoomControls) {
      zoomControls.style.top = `${panel.offsetTop + panel.offsetHeight + 12}px`;
      zoomControls.style.bottom = 'auto';
    }
  });
}

const styles = {
  health: feature => {
    const category = getCategory(feature);
    if (!enabledCategories.has(category)) return undefined;

    return new Style({
      image: new CircleStyle({
        radius: category === 'hospital' ? 7 : 5,
        fill: new Fill({ color: categoryColors[category] }),
        stroke: new Stroke({ color: '#ffffff', width: 1.5 })
      })
    });
  },

  accessibility: feature => {
    const distance = Number(feature.get('HubDist') ?? 0);
    let color = '#16a34a';

    if (distance > 5000) color = '#dc2626';
    else if (distance > 3000) color = '#f97316';
    else if (distance > 1000) color = '#eab308';

    return new Style({
      image: new CircleStyle({
        radius: 3,
        fill: new Fill({ color }),
        stroke: new Stroke({ color: '#ffffff', width: 0.5 })
      })
    });
  }
};

async function loadLayer(name, file, style, visible = true) {
  const response = await fetch(`/data/${file}`);

  if (!response.ok) {
    throw new Error(`Impossible de charger ${file} (${response.status})`);
  }

  const geojson = await response.json();

  const source = new VectorSource({
    features: new GeoJSON().readFeatures(geojson, {
      dataProjection: 'EPSG:4326',
      featureProjection: 'EPSG:3857'
    })
  });

  const layer = new VectorLayer({ source, style, visible });
  layer.set('layerName', name);

  layers[name] = layer;
  map.addLayer(layer);

  return source;
}

function addRow(label, value) {
  if (value === undefined || value === null || value === '') return;

  const row = document.createElement('div');
  row.className = 'popup-row';

  const title = document.createElement('span');
  title.textContent = label;

  const content = document.createElement('strong');
  content.textContent = String(value);

  row.append(title, content);
  popupContent.appendChild(row);
}

function showFeatureInfo(feature, layer) {
  const properties = feature.getProperties();
  const layerName = layer.get('layerName');

  popupContent.replaceChildren();

  const heading = document.createElement('h3');

  if (layerName === 'arrondissements') {
    // Pour les communes/arrondissements, afficher uniquement leur nom.
    heading.textContent = arrondissementName(feature);

  } else if (layerName === 'health') {
    heading.textContent = properties.name || 'Établissement de santé';

    addRow('Catégorie', categoryLabels[getCategory(feature)]);
    addRow('Type de soin', properties.healthcare);
    addRow('Spécialité', properties.healthcare_speciality);
    addRow('Arrondissement', properties.adm3_name || properties.adm3_ref_name1);
    addRow('Adresse', properties['addr:street']);
    addRow('Téléphone', properties.phone);

  } else if (layerName === 'accessibility') {
    heading.textContent = 'Cellule de population';

    addRow('Population estimée', formatNumber(getNumber(properties, ['pop_sum'])));
    addRow('Distance au soin le plus proche',
      properties.HubDist != null ? formatDistance(properties.HubDist) : null);
    addRow('Classe de proximité', properties.access_class);
    addRow('Population à plus de 3 km', properties.pop_over_3km);
    addRow('Population à plus de 5 km', properties.pop_over_5km);
  }

  popupContent.prepend(heading);
}

function formatDistance(value) {
  const distance = Number(value);
  if (!Number.isFinite(distance)) return 'Non renseigné';

  return distance >= 1000
    ? `${(distance / 1000).toFixed(2)} km`
    : `${Math.round(distance)} m`;
}

function updateCounters() {
  if (!healthSource) return;

  const features = healthSource.getFeatures().filter(feature =>
    enabledCategories.has(getCategory(feature))
  );

  const careCount = features.filter(feature =>
    ['hospital', 'clinic', 'doctors', 'dentist'].includes(getCategory(feature))
  ).length;

  document.getElementById('health-count').textContent = formatNumber(features.length);
  document.getElementById('care-count').textContent = formatNumber(careCount);
  document.getElementById('visible-count').textContent =
    `${formatNumber(features.length)} établissement(s) affiché(s)`;

  layers.health.changed();
}

function getHealthFeaturesForSelection(feature = null) {
  const features = healthSource.getFeatures();

  if (!feature) return features;

  const selectedName = normalizeName(arrondissementName(feature));

  return features.filter(healthFeature => {
    const healthName = normalizeName(
      healthFeature.get('adm3_name') ||
      healthFeature.get('adm3_ref_name1') ||
      ''
    );

    return healthName === selectedName;
  });
}

function getCategoryCounts(features) {
  const counts = {};

  Object.keys(categoryLabels).forEach(category => {
    counts[category] = 0;
  });

  features.forEach(feature => {
    const category = getCategory(feature);
    if (enabledCategories.has(category)) {
      counts[category]++;
    }
  });

  return counts;
}

function getTerritoryData(feature = null) {
  const features = feature
    ? [feature]
    : arrondissementSource.getFeatures();

  return {
    labels: features.map(arrondissementName),
    population: features.map(item =>
      getNumber(item.getProperties(), [
        'population_sum', 'pop_sum_sum', 'population'
      ]) ?? 0
    ),
    care: features.map(item =>
      getNumber(item.getProperties(), [
        'care_facility_count', 'care_facility_count_sum'
      ]) ?? 0
    )
  };
}

function getDistanceData(feature = null) {
  const features = feature
    ? [feature]
    : arrondissementSource.getFeatures();

  return {
    labels: features.map(arrondissementName),
    over3: features.map(item =>
      getNumber(item.getProperties(), ['pct_pop_over_3km']) ?? 0
    ),
    over5: features.map(item =>
      getNumber(item.getProperties(), ['pct_pop_over_5km']) ?? 0
    )
  };
}

function getGlobalIndicators() {
  const features = arrondissementSource.getFeatures();

  let population = 0;
  let care = 0;
  let pharmacy = 0;
  let populationOver3 = 0;
  let populationOver5 = 0;

  features.forEach(feature => {
    const p = feature.getProperties();

    const localPopulation = getNumber(p, [
      'population_sum', 'pop_sum_sum', 'population'
    ]) ?? 0;

    const localCare = getNumber(p, [
      'care_facility_count', 'care_facility_count_sum'
    ]) ?? 0;

    const localPharmacy = getNumber(p, [
      'pharmacy_count', 'pharmacy_count_sum'
    ]) ?? 0;

    const localOver3 = getNumber(p, ['pct_pop_over_3km']);
    const localOver5 = getNumber(p, ['pct_pop_over_5km']);

    population += localPopulation;
    care += localCare;
    pharmacy += localPharmacy;

    if (localOver3 !== null) {
      populationOver3 += localPopulation * localOver3 / 100;
    }

    if (localOver5 !== null) {
      populationOver5 += localPopulation * localOver5 / 100;
    }
  });

  return {
    population,
    care,
    pharmacy,
    density: population > 0 ? care / population * 100000 : null,
    over3: population > 0 ? populationOver3 / population * 100 : null,
    over5: population > 0 ? populationOver5 / population * 100 : null
  };
}


// Classement comparatif des arrondissements selon la vulnérabilité d'accès aux soins.
// Le score combine : 60 % de la population située à plus de 5 km et 40 % de la faiblesse de densité.
function getPriorityRanking() {
  const features = arrondissementSource.getFeatures();

  const records = features.map(feature => {
    const properties = feature.getProperties();
    return {
      feature,
      name: arrondissementName(feature),
      over5: getNumber(properties, ['pct_pop_over_5km']),
      density: getNumber(properties, ['care_facilities_per_100k'])
    };
  });

  const validOver5 = records.map(item => item.over5).filter(value => value !== null);
  const validDensity = records.map(item => item.density).filter(value => value !== null);

  const minOver5 = validOver5.length ? Math.min(...validOver5) : null;
  const maxOver5 = validOver5.length ? Math.max(...validOver5) : null;
  const minDensity = validDensity.length ? Math.min(...validDensity) : null;
  const maxDensity = validDensity.length ? Math.max(...validDensity) : null;

  function normalize(value, min, max) {
    if (value === null || min === null || max === null) return null;
    if (max === min) return 50;
    return (value - min) / (max - min) * 100;
  }

  return records.map(item => {
    const distanceScore = normalize(item.over5, minOver5, maxOver5);
    const densityScore = item.density === null
      ? null
      : normalize(item.density, minDensity, maxDensity) === null
        ? null
        : 100 - normalize(item.density, minDensity, maxDensity);

    let score = null;

    if (distanceScore !== null && densityScore !== null) {
      score = distanceScore * 0.6 + densityScore * 0.4;
    } else if (distanceScore !== null) {
      score = distanceScore;
    } else if (densityScore !== null) {
      score = densityScore;
    }

    return { ...item, score };
  }).sort((a, b) => {
    if (a.score === null && b.score === null) return a.name.localeCompare(b.name, 'fr');
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    return b.score - a.score;
  }).map((item, index, sorted) => {
    let level = 'Données insuffisantes';
    let className = 'priority-unknown';

    if (item.score !== null) {
      if (index < 2) {
        level = 'Priorité élevée';
        className = 'priority-high';
      } else if (index < 5) {
        level = 'Priorité moyenne';
        className = 'priority-medium';
      } else {
        level = 'Priorité plus faible';
        className = 'priority-low';
      }
    }

    return { ...item, rank: index + 1, level, className };
  });
}

function createPriorityPanel() {
  const sidebar = document.querySelector('.sidebar');
  const indicatorsPanel = document.querySelector('.analysis-kpis');
  if (!sidebar || !indicatorsPanel) return;

  if (!document.getElementById('priority-panel-styles')) {
    const style = document.createElement('style');
    style.id = 'priority-panel-styles';
    style.textContent = `
      .priority-panel { margin-top: 20px; padding: 13px; background: #fbfcfd; border: 1px solid #e3e9f0; border-radius: 9px; }
      .priority-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
      .priority-heading h2 { margin: 0 0 4px; color: #173b56; font-size: 13px; }
      .priority-heading p { margin: 0; color: #8190a2; font-size: 10px; }
      .priority-info { display: grid; place-items: center; width: 19px; height: 19px; border-radius: 50%; background: #e8f5f1; color: #087e70; font-size: 12px; font-weight: 700; }
      .priority-ranking { display: grid; gap: 6px; }
      .priority-item { width: 100%; display: flex; align-items: center; gap: 9px; padding: 9px 7px; border: 1px solid #e8edf3; border-radius: 7px; background: #fff; color: #172033; text-align: left; cursor: pointer; }
      .priority-item:hover { border-color: #087e70; background: #f5fbf9; }
      .priority-rank { display: grid; place-items: center; width: 25px; height: 25px; flex: 0 0 25px; border-radius: 6px; background: #edf2f7; color: #526075; font-size: 10px; font-weight: 700; }
      .priority-details { display: grid; gap: 3px; min-width: 0; flex: 1; }
      .priority-details strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
      .priority-level { font-size: 9px; font-weight: 600; }
      .priority-high { color: #b91c1c; }
      .priority-medium { color: #b45309; }
      .priority-low { color: #15803d; }
      .priority-unknown { color: #64748b; }
      .priority-score { flex-shrink: 0; color: #123a58; font-size: 11px; font-variant-numeric: tabular-nums; }
      .priority-method { margin: 10px 0 0; color: #7b8798; font-size: 9px; line-height: 1.5; }
    `;
    document.head.appendChild(style);
  }

  let panel = document.getElementById('priority-panel');
  if (!panel) {
    panel = document.createElement('section');
    panel.id = 'priority-panel';
    panel.className = 'priority-panel';
    indicatorsPanel.insertAdjacentElement('afterend', panel);
  }

  panel.innerHTML = `
    <div class="priority-heading">
      <div>
        <h2>Arrondissements prioritaires</h2>
        <p>Classement comparatif des besoins</p>
      </div>
      <span class="priority-info" title="Score relatif calculé à partir des indicateurs disponibles">i</span>
    </div>
    <div id="priority-ranking" class="priority-ranking"></div>
    <p class="priority-method">
      Score relatif : 60 % population à plus de 5 km et 40 % faiblesse de la densité de soins.
      Les niveaux sont classés entre les sept arrondissements ; ils ne constituent pas un seuil sanitaire officiel.
    </p>
  `;

  updatePriorityPanel();
}

function updatePriorityPanel() {
  const container = document.getElementById('priority-ranking');
  if (!container || !arrondissementSource) return;

  const ranking = getPriorityRanking();
  container.replaceChildren();

  ranking.forEach(item => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'priority-item';
    button.title = `Afficher ${item.name} sur la carte`;

    const rank = document.createElement('span');
    rank.className = 'priority-rank';
    rank.textContent = String(item.rank).padStart(2, '0');

    const details = document.createElement('span');
    details.className = 'priority-details';

    const name = document.createElement('strong');
    name.textContent = item.name;

    const level = document.createElement('small');
    level.className = `priority-level ${item.className}`;
    level.textContent = item.level;

    details.append(name, level);

    const score = document.createElement('strong');
    score.className = 'priority-score';
    score.textContent = item.score === null ? '—' : `${Math.round(item.score)}/100`;

    button.append(rank, details, score);
    button.addEventListener('click', () => {
      updateDashboard(item.feature);
      popup.setPosition(undefined);

      const extent = item.feature.getGeometry()?.getExtent();
      if (extent) {
        map.getView().fit(extent, {
          padding: [70, 70, 70, 70],
          maxZoom: 14,
          duration: 450
        });
      }
    });

    container.appendChild(button);
  });
}

// Diagnostic territorial dynamique : comparaison à la moyenne des sept arrondissements.
function getDiagnosticMetrics(feature) {
  const features = arrondissementSource.getFeatures();
  const fields = {
    density: 'care_facilities_per_100k',
    over3: 'pct_pop_over_3km',
    over5: 'pct_pop_over_5km'
  };

  const averages = {};
  Object.entries(fields).forEach(([key, field]) => {
    const values = features
      .map(item => getNumber(item.getProperties(), [field]))
      .filter(value => value !== null);
    averages[key] = values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
  });

  const p = feature.getProperties();
  const population = getNumber(p, ['population_sum', 'pop_sum_sum', 'population']);
  const care = getNumber(p, ['care_facility_count', 'care_facility_count_sum']);
  const pharmacy = getNumber(p, ['pharmacy_count', 'pharmacy_count_sum']);

  return {
    name: arrondissementName(feature),
    population,
    care,
    pharmacy,
    density: getNumber(p, [fields.density]),
    over3: getNumber(p, [fields.over3]),
    over5: getNumber(p, [fields.over5]),
    averages
  };
}

function getDiagnosticPriority(feature) {
  return getPriorityRanking().find(item => item.feature === feature) || null;
}

function createDiagnosticPanel() {
  const dashboard = document.querySelector('.dashboard');
  const mapPanel = document.querySelector('.map-panel');
  if (!dashboard || !mapPanel) return;

  // Créer une colonne centrale contenant la carte puis le diagnostic.
  // Cela conserve les trois grandes colonnes du tableau de bord.
  let centralColumn = document.getElementById('central-column');
  if (!centralColumn) {
    centralColumn = document.createElement('div');
    centralColumn.id = 'central-column';
    centralColumn.className = 'central-column';
    dashboard.insertBefore(centralColumn, mapPanel);
    centralColumn.appendChild(mapPanel);
  }

  if (!document.getElementById('diagnostic-panel-styles')) {
    const style = document.createElement('style');
    style.id = 'diagnostic-panel-styles';
    style.textContent = `
      .central-column { display:flex; flex-direction:column; gap:10px; min-width:0; min-height:0; height:100%; }
      .central-column > .map-panel { flex:1 1 auto; min-height:360px; min-width:0; }
      .diagnostic-panel { flex:0 0 auto; min-width:0; max-height:178px; overflow:hidden; padding:9px 12px; background:#fff; border:1px solid #e3e9f0; border-radius:12px; box-shadow:0 1px 3px rgba(15,23,42,.03); }
      .diagnostic-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:5px; }
      .diagnostic-heading h2 { margin:0; color:#173b56; font-size:14px; }
      .diagnostic-heading p { margin:2px 0 0; color:#8190a2; font-size:10px; }
      .diagnostic-priority { display:inline-block; padding:4px 7px; border-radius:5px; background:#fef2f2; color:#b91c1c; font-size:9px; font-weight:700; white-space:nowrap; }
      .diagnostic-priority.medium { background:#fff7ed; color:#b45309; }
      .diagnostic-priority.low { background:#ecfdf5; color:#15803d; }
      .diagnostic-priority.unknown { background:#f1f5f9; color:#64748b; }
      .diagnostic-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:7px; margin:5px 0; }
      .diagnostic-metric { padding:7px 9px; border:1px solid #e5edf2; border-radius:7px; background:#fbfdff; min-width:0; }
      .diagnostic-metric span { display:block; color:#718096; font-size:9px; line-height:1.25; }
      .diagnostic-metric strong { display:block; margin-top:3px; color:#123a58; font-size:14px; line-height:1.2; overflow-wrap:anywhere; }
      .diagnostic-comparison { margin-top:2px; color:#8190a2; font-size:8px; line-height:1.2; }
      .diagnostic-text { margin:5px 0 0; padding:6px 9px; background:#f8fbfd; border-left:3px solid #087e70; border-radius:5px; color:#405069; font-size:9px; line-height:1.35; }
      .diagnostic-global-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px; margin-top:5px; }
      .diagnostic-global-item { padding:6px 9px; background:#fbfdff; border:1px solid #e5edf2; border-radius:7px; font-size:9px; line-height:1.3; color:#405069; }
      .diagnostic-global-item strong { color:#123a58; }
      .diagnostic-panel .priority-method { margin:4px 0 0; font-size:8px; line-height:1.25; }
      @media (min-width:1101px) {
        .diagnostic-panel.is-detail .diagnostic-grid { grid-template-columns:repeat(6,minmax(0,1fr)); }
      }
      @media (max-width:1100px) {
        .central-column { grid-column:2; height:auto; }
        .central-column > .map-panel { min-height:560px; }
        .diagnostic-panel { max-height:none; overflow:visible; }
      }
      @media (max-width:700px) {
        .central-column { width:100%; }
        .central-column > .map-panel { min-height:550px; }
        .diagnostic-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
        .diagnostic-global-list { grid-template-columns:1fr; }
      }
    `;
    document.head.appendChild(style);
  }

  let panel = document.getElementById('diagnostic-panel');
  if (!panel) {
    panel = document.createElement('section');
    panel.id = 'diagnostic-panel';
    panel.className = 'diagnostic-panel';
    centralColumn.appendChild(panel);
  } else if (panel.parentElement !== centralColumn) {
    centralColumn.appendChild(panel);
  }

  updateDiagnosticPanel();
}

function updateDiagnosticPanel(feature = null) {
  const panel = document.getElementById('diagnostic-panel');
  if (!panel || !arrondissementSource) return;

  panel.replaceChildren();
  panel.classList.toggle('is-global', !feature);
  panel.classList.toggle('is-detail', Boolean(feature));

  const heading = document.createElement('div');
  heading.className = 'diagnostic-heading';
  const headingText = document.createElement('div');
  const title = document.createElement('h2');
  title.textContent = 'Diagnostic territorial';
  const subtitle = document.createElement('p');
  subtitle.textContent = feature ? `Analyse de ${arrondissementName(feature)}` : 'Synthèse automatique de Yaoundé';
  headingText.append(title, subtitle);
  heading.appendChild(headingText);
  panel.appendChild(heading);

  if (!feature) {
    const indicators = getGlobalIndicators();
    const ranking = getPriorityRanking();
    const highestDistance = [...ranking].filter(item => item.over5 !== null).sort((a, b) => b.over5 - a.over5)[0];
    const lowestDensity = [...ranking].filter(item => item.density !== null).sort((a, b) => a.density - b.density)[0];

    const grid = document.createElement('div');
    grid.className = 'diagnostic-grid';
    const metrics = [
      ['Population estimée', formatNumber(indicators.population)],
      ['Structures de soins', formatNumber(indicators.care)],
      ['Population à plus de 3 km', formatPercent(indicators.over3)],
      ['Population à plus de 5 km', formatPercent(indicators.over5)]
    ];
    metrics.forEach(([label, value]) => {
      const card = document.createElement('div');
      card.className = 'diagnostic-metric';
      const name = document.createElement('span');
      name.textContent = label;
      const result = document.createElement('strong');
      result.textContent = value;
      card.append(name, result);
      grid.appendChild(card);
    });
    panel.appendChild(grid);

    const list = document.createElement('div');
    list.className = 'diagnostic-global-list';
    const distanceItem = document.createElement('div');
    distanceItem.className = 'diagnostic-global-item';
    distanceItem.textContent = highestDistance
      ? `Plus forte part de population à plus de 5 km : ${highestDistance.name} (${formatPercent(highestDistance.over5)}).`
      : 'La part de population éloignée n’est pas disponible pour tous les arrondissements.';
    const densityItem = document.createElement('div');
    densityItem.className = 'diagnostic-global-item';
    densityItem.textContent = lowestDensity
      ? `Plus faible densité de structures de soins : ${lowestDensity.name} (${formatNumber(lowestDensity.density, 2)} pour 100 000 habitants).`
      : 'La densité des structures de soins n’est pas disponible.';
    list.append(distanceItem, densityItem);
    panel.appendChild(list);

    const note = document.createElement('p');
    note.className = 'diagnostic-text';
    note.textContent = 'Cette synthèse met en évidence les contrastes entre arrondissements. Les distances sont calculées à vol d’oiseau et ne mesurent ni les temps de trajet routier, ni la capacité réelle des établissements.';
    panel.appendChild(note);
    return;
  }

  const data = getDiagnosticMetrics(feature);
  const priority = getDiagnosticPriority(feature);
  const priorityBadge = document.createElement('span');
  priorityBadge.className = 'diagnostic-priority';
  if (priority?.className === 'priority-medium') priorityBadge.classList.add('medium');
  else if (priority?.className === 'priority-low') priorityBadge.classList.add('low');
  else if (!priority || priority.score === null) priorityBadge.classList.add('unknown');
  priorityBadge.textContent = priority ? priority.level : 'Priorité indéterminée';
  heading.appendChild(priorityBadge);

  const grid = document.createElement('div');
  grid.className = 'diagnostic-grid';
  const metricDefinitions = [
    { label: 'Population estimée', value: formatNumber(data.population), key: null },
    { label: 'Structures de soins', value: formatNumber(data.care), key: null },
    { label: 'Structures / 100 000 hab.', value: formatNumber(data.density, 2), key: 'density', inverse: true },
    { label: 'Population à plus de 3 km', value: formatPercent(data.over3), key: 'over3' },
    { label: 'Population à plus de 5 km', value: formatPercent(data.over5), key: 'over5' },
    { label: 'Score de priorité', value: priority?.score === null || !priority ? 'Non calculé' : `${Math.round(priority.score)}/100`, key: null }
  ];

  metricDefinitions.forEach(metric => {
    const card = document.createElement('div');
    card.className = 'diagnostic-metric';
    const label = document.createElement('span');
    label.textContent = metric.label;
    const value = document.createElement('strong');
    value.textContent = metric.value;
    card.append(label, value);

    if (metric.key) {
      const average = data.averages[metric.key];
      const actual = data[metric.key];
      const comparison = document.createElement('div');
      comparison.className = 'diagnostic-comparison';
      if (average !== null && actual !== null) {
        const delta = actual - average;
        const sign = delta > 0 ? '+' : '';
        comparison.textContent = `Moyenne des arrondissements : ${formatNumber(average, 1)}${metric.key === 'density' ? '' : ' %'} (${sign}${formatNumber(delta, 1)})`;
      } else {
        comparison.textContent = 'Comparaison indisponible';
      }
      card.appendChild(comparison);
    }

    grid.appendChild(card);
  });
  panel.appendChild(grid);

  const observations = [];
  if (data.over5 !== null && data.averages.over5 !== null) {
    if (data.over5 > data.averages.over5 + 2) {
      observations.push('La part de population située à plus de 5 km est supérieure à la moyenne des arrondissements.');
    } else if (data.over5 < data.averages.over5 - 2) {
      observations.push('La part de population située à plus de 5 km est inférieure à la moyenne des arrondissements.');
    } else {
      observations.push('La part de population située à plus de 5 km est proche de la moyenne des arrondissements.');
    }
  }
  if (data.density !== null && data.averages.density !== null) {
    if (data.density < data.averages.density * 0.9) {
      observations.push('La densité de structures de soins est inférieure à la moyenne territoriale.');
    } else if (data.density > data.averages.density * 1.1) {
      observations.push('La densité de structures de soins est supérieure à la moyenne territoriale.');
    } else {
      observations.push('La densité de structures de soins est proche de la moyenne territoriale.');
    }
  }
  if (data.over3 !== null && data.averages.over3 !== null && data.over3 > data.averages.over3 + 2) {
    observations.push('La part de population à plus de 3 km mérite également une attention particulière.');
  }

  const interpretation = document.createElement('p');
  interpretation.className = 'diagnostic-text';
  interpretation.textContent = observations.length
    ? observations.join(' ')
    : 'Les données disponibles ne permettent pas de produire une interprétation complète pour cet arrondissement.';
  panel.appendChild(interpretation);

  const limitation = document.createElement('p');
  limitation.className = 'priority-method';
  limitation.textContent = 'Interprétation comparative à l’échelle des sept arrondissements. La distance est mesurée à vol d’oiseau ; elle ne représente pas un temps de trajet ni l’accessibilité effective aux soins.';
  panel.appendChild(limitation);
}

function updateGlobalKpis() {
  const data = getGlobalIndicators();

  const setKpi = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  };

  setKpi('population-kpi', formatNumber(data.population));
  setKpi('care-kpi', formatNumber(data.care));
  setKpi('pharmacy-kpi', formatNumber(data.pharmacy));
  setKpi('care-density-kpi', formatNumber(data.density, 2));
  setKpi('over3-kpi', formatPercent(data.over3));
  setKpi('over5-kpi', formatPercent(data.over5));
}

function getRankingData(feature = null) {
  const features = feature
    ? [feature]
    : arrondissementSource.getFeatures();

  return features.map(item => {
    const p = item.getProperties();

    return {
      name: arrondissementName(item),
      density: getNumber(p, ['care_facilities_per_100k']) ?? 0
    };
  }).sort((a, b) => b.density - a.density);
}

function createCharts() {
  const commonOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'bottom',
        labels: {
          usePointStyle: true,
          padding: 16,
          font: { size: 11 }
        }
      }
    }
  };

  categoryChart = new Chart(
    document.getElementById('category-chart'),
    {
      type: 'doughnut',
      data: {
        labels: Object.values(categoryLabels),
        datasets: [{
          data: Object.keys(categoryLabels).map(() => 0),
          backgroundColor: Object.values(categoryColors),
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        ...commonOptions,
        cutout: '62%'
      }
    }
  );

  territoryChart = new Chart(
    document.getElementById('territory-chart'),
    {
      type: 'bar',
      data: {
        labels: [],
        datasets: [
          {
            label: 'Population',
            data: [],
            backgroundColor: '#2563eb',
            yAxisID: 'y'
          },
          {
            label: 'Structures de soins',
            data: [],
            backgroundColor: '#16a34a',
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        ...commonOptions,
        scales: {
          y: {
            beginAtZero: true,
            position: 'left',
            title: {
              display: true,
              text: 'Population'
            },
            ticks: {
              callback: value => Number(value).toLocaleString('fr-FR')
            }
          },
          y1: {
            beginAtZero: true,
            position: 'right',
            grid: {
              drawOnChartArea: false
            },
            title: {
              display: true,
              text: 'Structures'
            }
          }
        }
      }
    }
  );

  distanceChart = new Chart(
    document.getElementById('distance-chart'),
    {
      type: 'bar',
      data: {
        labels: [],
        datasets: [
          {
            label: 'À plus de 3 km',
            data: [],
            backgroundColor: '#f97316'
          },
          {
            label: 'À plus de 5 km',
            data: [],
            backgroundColor: '#dc2626'
          }
        ]
      },
      options: {
        ...commonOptions,
        scales: {
          y: {
            beginAtZero: true,
            max: 100,
            title: {
              display: true,
              text: 'Population concernée (%)'
            },
            ticks: {
              callback: value => `${value} %`
            }
          }
        }
      }
    }
  );

  rankingChart = new Chart(
    document.getElementById('ranking-chart'),
    {
      type: 'bar',
      data: {
        labels: [],
        datasets: [{
          label: 'Structures pour 100 000 habitants',
          data: [],
          backgroundColor: '#087e70',
          borderRadius: 5
        }]
      },
      options: {
        ...commonOptions,
        indexAxis: 'y',
        plugins: {
          legend: { display: false }
        },
        scales: {
          x: {
            beginAtZero: true,
            title: {
              display: true,
              text: 'Structures / 100 000 habitants'
            }
          },
          y: {
            ticks: {
              font: { size: 10 }
            }
          }
        }
      }
    }
  );
}

function updateCharts(feature = null) {
  if (!categoryChart || !territoryChart || !distanceChart || !rankingChart) return;

  const healthFeatures = getHealthFeaturesForSelection(feature);
  const categoryCounts = getCategoryCounts(healthFeatures);

  categoryChart.data.datasets[0].data =
    Object.keys(categoryLabels).map(category =>
      enabledCategories.has(category) ? categoryCounts[category] : 0
    );

  categoryChart.update();

  const territory = getTerritoryData(feature);

  territoryChart.data.labels = territory.labels;
  territoryChart.data.datasets[0].data = territory.population;
  territoryChart.data.datasets[1].data = territory.care;
  territoryChart.update();

  const distance = getDistanceData(feature);

  distanceChart.data.labels = distance.labels;
  distanceChart.data.datasets[0].data = distance.over3;
  distanceChart.data.datasets[1].data = distance.over5;
  distanceChart.update();

  const ranking = getRankingData(feature);

  rankingChart.data.labels = ranking.map(item => item.name);
  rankingChart.data.datasets[0].data = ranking.map(item => item.density);
  rankingChart.update();

  document.getElementById('charts-scope').textContent = feature
    ? `Analyse de ${arrondissementName(feature)}`
    : 'Vue globale de Yaoundé';
}

function updateDashboard(feature = null) {
  const panelTitle = document.getElementById('dashboard-scope');
  const resetButton = document.getElementById('reset-selection');

  if (!feature) {
    selectedArrondissement = null;
    panelTitle.textContent = 'Vue globale de Yaoundé';
    resetButton.hidden = true;

    updateGlobalKpis();

    layers.arrondissements.changed();
    updateCharts();
    updateDiagnosticPanel();
    return;
  }

  selectedArrondissement = feature;
  const p = feature.getProperties();

  panelTitle.textContent = arrondissementName(feature);
  resetButton.hidden = false;

  const setKpi = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  };

  setKpi('population-kpi', formatNumber(getNumber(p, ['population_sum', 'pop_sum_sum', 'population'])));
  setKpi('care-kpi', formatNumber(getNumber(p, ['care_facility_count', 'care_facility_count_sum'])));
  setKpi('pharmacy-kpi', formatNumber(getNumber(p, ['pharmacy_count', 'pharmacy_count_sum'])));
  setKpi('care-density-kpi', formatNumber(getNumber(p, ['care_facilities_per_100k']), 2));
  setKpi('over3-kpi', formatPercent(getNumber(p, ['pct_pop_over_3km'])));
  setKpi('over5-kpi', formatPercent(getNumber(p, ['pct_pop_over_5km'])));

  layers.arrondissements.changed();
  updateCharts(feature);
  updateDiagnosticPanel(feature);
}

function initializeCategoryFilters() {
  document.querySelectorAll('[data-category]').forEach(control => {
    control.addEventListener('change', event => {
      const category = event.target.dataset.category;

      if (event.target.checked) enabledCategories.add(category);
      else enabledCategories.delete(category);

      updateCounters();
      updateCharts(selectedArrondissement);
      popup.setPosition(undefined);
    });
  });

  document.getElementById('select-all-categories').addEventListener('click', () => {
    document.querySelectorAll('[data-category]').forEach(control => {
      control.checked = true;
      enabledCategories.add(control.dataset.category);
    });

    updateCounters();
    updateCharts(selectedArrondissement);
  });

  document.getElementById('clear-categories').addEventListener('click', () => {
    document.querySelectorAll('[data-category]').forEach(control => {
      control.checked = false;
      enabledCategories.delete(control.dataset.category);
    });

    updateCounters();
    updateCharts(selectedArrondissement);
  });
}


function initializeMapTools() {
  const basemapSelect = document.getElementById('basemap-select');
  basemapSelect?.addEventListener('change', () => {
    Object.entries(baseLayers).forEach(([key, layer]) => {
      layer.setVisible(key === basemapSelect.value);
    });
  });

  const searchInput = document.getElementById('facility-search');
  const results = document.getElementById('search-results');
  if (!searchInput || !results) return;

  const searchItems = () => {
    const query = searchInput.value.trim().toLocaleLowerCase('fr');
    results.replaceChildren();
    if (query.length < 2) {
      results.hidden = true;
      return;
    }

    const matches = [];
    healthSource.getFeatures().forEach(feature => {
      const p = feature.getProperties();
      const name = String(p.name || p.name_fr || p.name_en || 'Établissement sans nom');
      const category = categoryLabels[getCategory(feature)] || 'Autre';
      const district = p.adm3_name || p.adm3_ref_name1 || '';
      const haystack = `${name} ${category} ${district}`.toLocaleLowerCase('fr');
      if (haystack.includes(query)) {
        matches.push({ feature, name, category, district });
      }
    });

    matches.slice(0, 12).forEach(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'search-result';
      const primary = document.createElement('strong');
      primary.textContent = item.name;
      const secondary = document.createElement('span');
      secondary.textContent = [item.category, item.district].filter(Boolean).join(' · ');
      button.append(primary, secondary);
      button.addEventListener('click', () => {
        const feature = item.feature;
        const geometry = feature.getGeometry();
        if (!geometry) return;
        const coordinate = geometry.getCoordinates();
        map.getView().animate({
          center: coordinate,
          zoom: Math.max(map.getView().getZoom() || 12, 16),
          duration: 450
        });
        showFeatureInfo(feature, layers.health);
        popup.setPosition(coordinate);
        results.hidden = true;
        searchInput.value = item.name;
      });
      results.appendChild(button);
    });

    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.textContent = 'Aucun établissement correspondant.';
      results.appendChild(empty);
    } else if (matches.length > 12) {
      const more = document.createElement('div');
      more.className = 'search-empty';
      more.textContent = `${matches.length - 12} autre(s) résultat(s) — affinez votre recherche.`;
      results.appendChild(more);
    }
    results.hidden = false;
  };

  searchInput.addEventListener('input', searchItems);
  searchInput.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      results.hidden = true;
      searchInput.blur();
    }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.map-search')) results.hidden = true;
  });

  document.getElementById('print-diagnostic')?.addEventListener('click', () => {
    const diagnostic = document.getElementById('diagnostic-panel');
    const categoryCard = document.getElementById('report-category-card');
    if (!diagnostic || !categoryCard) return;
    document.body.classList.add('printing-diagnostic');
    // Recalcule le graphique dans son format d'impression avant l'ouverture du dialogue PDF.
    window.requestAnimationFrame(() => {
      categoryChart?.resize();
      window.print();
    });
  });

  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-diagnostic');
    categoryChart?.resize();
  });
}

function showError(message) {
  const status = document.getElementById('status');
  status.textContent = message;
  status.classList.add('error');
}

async function initialize() {
  try {
    document.getElementById('status').textContent = 'Chargement des données…';

    arrondissementSource = await loadLayer(
      'arrondissements',
      'arrondissements.geojson',
      getArrondissementStyle
    );

    healthSource = await loadLayer(
      'health',
      'health_facilities.geojson',
      styles.health
    );

    await loadLayer(
      'accessibility',
      'accessibility.geojson',
      styles.accessibility,
      false
    );

    document.getElementById('arrondissement-count').textContent =
      formatNumber(arrondissementSource.getFeatures().length);

    initializeCategoryFilters();
    updateCounters();
    createChoroplethControl();

    globalExtent = arrondissementSource.getExtent();

    createCharts();
    updateDashboard();
    createPriorityPanel();
    createDiagnosticPanel();
    updateDiagnosticPanel();
    initializeMapTools();

    if (globalExtent.every(Number.isFinite)) {
      map.getView().fit(globalExtent, {
        padding: [45, 45, 45, 45],
        maxZoom: 14,
        duration: 500
      });
    }

    document.querySelectorAll('[data-layer]').forEach(control => {
      control.addEventListener('change', event => {
        const layer = layers[event.target.dataset.layer];
        if (layer) layer.setVisible(event.target.checked);
        popup.setPosition(undefined);
      });
    });

    map.on('singleclick', event => {
      let selectedFeature = null;
      let selectedLayer = null;

      map.forEachFeatureAtPixel(event.pixel, (feature, layer) => {
        if (layer instanceof VectorLayer) {
          selectedFeature = feature;
          selectedLayer = layer;
          return true;
        }
        return false;
      });

      if (!selectedFeature || !selectedLayer) {
        popup.setPosition(undefined);

        // Un clic dans le vide annule la sélection et rétablit la vue globale.
        if (selectedArrondissement) {
          updateDashboard();

          if (globalExtent?.every(Number.isFinite)) {
            map.getView().fit(globalExtent, {
              padding: [45, 45, 45, 45],
              maxZoom: 14,
              duration: 500
            });
          }
        }
        return;
      }

      if (selectedLayer.get('layerName') === 'arrondissements') {
        updateDashboard(selectedFeature);
      }

      showFeatureInfo(selectedFeature, selectedLayer);
      popup.setPosition(event.coordinate);
    });

    map.on('pointermove', event => {
      map.getTargetElement().style.cursor =
        map.hasFeatureAtPixel(event.pixel) ? 'pointer' : '';
    });

    document.getElementById('reset-selection').addEventListener('click', () => {
      updateDashboard();
      popup.setPosition(undefined);

      if (globalExtent?.every(Number.isFinite)) {
        map.getView().fit(globalExtent, {
          padding: [45, 45, 45, 45],
          maxZoom: 14,
          duration: 500
        });
      }
    });

    document.getElementById('analysis-toggle').addEventListener('change', () => {
      setTimeout(() => map.updateSize(), 260);
    });

    document.getElementById('status').textContent =
      'Données chargées avec succès.';

  } catch (error) {
    console.error(error);
    showError(`Erreur : ${error.message}`);
  }
}

initialize();
