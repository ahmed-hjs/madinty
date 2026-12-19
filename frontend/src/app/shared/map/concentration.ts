import type * as Leaflet from 'leaflet';

export interface ConcentrationPoint {
  lat: number;
  lng: number;
  /** 1 = poids de référence ; les rayons des cercles sont proportionnels. */
  weight: number;
}

/**
 * Vue de concentration (F-15) en cercles Leaflet concentriques et semi-transparents :
 * leur superposition fait ressortir les zones denses, sans plugin de heatmap.
 * Partagée par la carte d'accueil et la page Indicateurs de l'organisme.
 * Leaflet est passé en paramètre pour permettre son chargement à la demande.
 */
export function drawConcentration(
  L: typeof Leaflet,
  layer: Leaflet.LayerGroup,
  points: ConcentrationPoint[],
  intensity = 1,
): void {
  layer.clearLayers();
  const common = { stroke: false, interactive: false } as const;
  const o = (v: number) => Math.min(0.6, v * intensity);
  for (const p of points) {
    const w = p.weight;
    L.circle([p.lat, p.lng], { ...common, radius: 520 * w, fillColor: '#FBBC04', fillOpacity: o(0.1) }).addTo(layer);
    L.circle([p.lat, p.lng], { ...common, radius: 340 * w, fillColor: '#EA4335', fillOpacity: o(0.1) }).addTo(layer);
    L.circle([p.lat, p.lng], { ...common, radius: 180 * w, fillColor: '#EA4335', fillOpacity: o(0.14) }).addTo(layer);
  }
}

/** Poids d'une cellule agrégée : croissance en racine carrée pour garder une lecture proportionnelle. */
export function weightForCount(count: number): number {
  return Math.min(2.6, 0.6 + 0.4 * Math.sqrt(Math.max(1, count)));
}

export const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
