// The campus basemap: OpenFreeMap vector tiles drawn by MapLibre GL, with no
// text of its own. Building pills are the only labels, so street names, POIs
// and shields (every symbol layer) are removed from the style, and a few fills
// are retinted to the app's warm palette. MapLibre is a separate chunk,
// loaded the first time a map is shown.
//
// OpenFreeMap: free, no API key, no registration (https://openfreemap.org).
// Data © OpenMapTiles © OpenStreetMap contributors; credited in the map, with
// the style licences on /credits. Satellite view is New Jersey's 2020
// orthophotography (1 ft per pixel, NJ Office of GIS), sharp to rooftop level,
// over USGS orthoimagery (public domain) for anything outside the state.

export const STYLE_URL = { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' };

/** Credits for what is on screen: the vector map's three, or (satellite) its source's own line. */
export const ATTRIBUTION = {
  map: [
    '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>',
    '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a>',
    '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
    '<a href="/credits">Credits</a>',
  ],
  satellite: ['<a href="/credits">Credits</a>'],
  blank: ['<a href="/credits">Credits</a>'],
};

const TINTS = {
  light: { background: '#f1eee7', building: '#e3dfd5', water: '#cfdce4', park: '#dfe6d3', landuse_park: '#dfe6d3', landuse_residential: '#ece8e0' },
  dark: { background: '#16171a', building: '#24262b', water: '#18222b', park: '#1a231c', landuse_park: '#1a231c', landuse_residential: '#1a1b1f' },
};

let lib = null;
export function loadMapLibre() {
  lib ??= Promise.all([import('./maplibre.js'), import('maplibre-gl/dist/maplibre-gl-worker.mjs?url')])
    .then(([mod, worker]) => {
      const maplibre = mod.maplibre.default ?? mod.maplibre;
      // The stylesheet travels inside the library's chunk, so it can never be
      // missing while the library is there. First in <head>: app.css wins ties.
      if (!document.querySelector('style[data-maplibre]')) {
        const style = document.createElement('style');
        style.dataset.maplibre = '';
        style.textContent = mod.css;
        document.head.prepend(style);
      }
      // MapLibre 6 parses tiles in a module worker; the build emits it as its own hashed file.
      maplibre.setWorkerUrl(worker.default);
      // Satellite draws two photo providers at once; with MapLibre's default of
      // 16 image requests, a stalled one would starve the other. 48 lets both run.
      maplibre.setMaxParallelImageRequests?.(48);
      return maplibre;
    })
    .catch(error => { lib = null; throw error; });
  return lib;
}

/**
 * The style without text: no symbol layers, no sprite or glyphs to fetch,
 * pattern fills (which need the sprite) made solid, credits moved to the control.
 */
export function quietStyle(style, theme = 'light') {
  const tint = TINTS[theme] || TINTS.light;
  const layers = (style.layers || []).filter(layer => layer.type !== 'symbol').map(layer => {
    let paint = layer.paint || {};
    if ('fill-pattern' in paint) {
      const { 'fill-pattern': _, ...rest } = paint;
      paint = { ...rest, 'fill-color': tint.park, 'fill-opacity': rest['fill-opacity'] ?? 0.6 };
    }
    const colour = tint[layer.id];
    const key = layer.type === 'background' ? 'background-color' : layer.type === 'fill' ? 'fill-color' : null;
    if (colour && key) paint = { ...paint, [key]: colour };
    return paint === layer.paint ? layer : { ...layer, paint };
  });
  const sources = Object.fromEntries(Object.entries(style.sources || {}).map(([id, source]) => [id, { ...source, attribution: '' }]));
  const { sprite, glyphs, ...rest } = style;
  return { ...rest, sources, layers };
}

export const NJ_TILES = 'https://maps.nj.gov/arcgis/rest/services/Basemap/Orthos_Natural_2020_NJ_WM/MapServer/tile/{z}/{y}/{x}';
export const USGS_TILES = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
const NJ_CREDIT = '<a href="https://njgin.nj.gov/" target="_blank" rel="noopener">Imagery: NJ Office of GIS, 2020</a>';
const USGS_CREDIT = '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noopener">USDA, USGS The National Map</a>';
// Of the photo layers, the imagery that counts for "ready": the state's.
export const SATELLITE_PRIMARY = 'nj';

/** Aerial photography under the pills, a touch dimmed in dark mode. */
export const satelliteStyle = theme => {
  const paint = theme === 'dark' ? { 'raster-brightness-max': 0.78, 'raster-saturation': -0.1 } : { 'raster-contrast': 0.05 };
  return {
    version: 8,
    sources: {
      // USGS first: it needs few tiles (to zoom 16), so it is asked first and
      // never waits behind the state's many.
      usgs: { type: 'raster', tiles: [USGS_TILES], tileSize: 256, maxzoom: 16, attribution: USGS_CREDIT },
      // NJ's 2020 orthophotos: 1 ft pixels, cached in Web Mercator to zoom 20.
      nj: { type: 'raster', tiles: [NJ_TILES], tileSize: 256, minzoom: 8, maxzoom: 20, bounds: [-75.6, 38.9, -73.88, 41.36], attribution: NJ_CREDIT },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': theme === 'dark' ? '#101113' : '#d9d6cf' } },
      { id: 'usgs', type: 'raster', source: 'usgs', paint },
      { id: 'nj', type: 'raster', source: 'nj', paint: { ...paint, 'raster-fade-duration': 200 } },
    ],
  };
};

/** Used when the real style cannot load: a plain ground, so the pills still sit in place. */
export const blankStyle = theme => ({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': TINTS[theme]?.background || TINTS.light.background } }] });

export async function fetchStyle(theme, signal) {
  const response = await fetch(STYLE_URL[theme] || STYLE_URL.light, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error(`Map style returned ${response.status}`);
  return quietStyle(await response.json(), theme);
}

export function supportsWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch { return false; }
}

export const MESSAGES = {
  loading: 'Loading map. You can use the building list while waiting.',
  ready: 'Map ready. Building points are approximate, not verified entrances.',
  offline: 'You are offline. Use the building list; the map may be unavailable.',
  'base-error': 'The map could not load. Retry or use the building list to find rooms.',
  timeout: 'Map loading timed out. Retry or use the building list to find rooms.',
  'lib-error': 'The map could not download. Reload the page to try again, or use the building list.',
  partial: 'Part of the map imagery did not load. Retry, or keep using the map and the building list.',
  unavailable: 'Map unavailable. Use the building list to find rooms.',
};
export const status = state => ({ state, message: MESSAGES[state], fallback: state !== 'ready' });
