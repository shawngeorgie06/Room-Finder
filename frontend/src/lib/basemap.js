// The campus basemap: OpenFreeMap vector tiles drawn by MapLibre GL, with no
// text of its own. Building pills are the only labels, so street names, POIs
// and shields (every symbol layer) are removed from the style, and a few fills
// are retinted to the app's warm palette. MapLibre is a separate chunk,
// loaded the first time a map is shown.
//
// OpenFreeMap: free, no API key, no registration (https://openfreemap.org).
// Data © OpenMapTiles © OpenStreetMap contributors; credited in the map, with
// the style licences on /credits. Satellite view, with the site's ArcGIS key, is
// Esri World Imagery: summer, near-midday photography in natural colour, the
// kind Apple and Google Maps show (soft shadows, sharp to rooftop level).
// Without a key it is New Jersey's 2020 orthophotos. Either way over USGS
// orthoimagery (public domain) for any gap, shown as photographed: no dimming.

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
  // Phones in dark mode: a small map, held at arm's length outdoors, needs more
  // than near-black. Charcoal ground, streets a step lighter, blue water and
  // green parks, so the campus reads at a glance (the desktop keeps 'dark').
  'dark-phone': {
    background: '#2a2c31', landuse_residential: '#2d2f34', building: '#3a3d44',
    water: '#1f3447', waterway: '#1f3447', park: '#26382d', landuse_park: '#26382d', landcover_wood: '#26382d',
    road_area_pier: '#2a2c31', road_pier: '#2a2c31', highway_path: '#3d4047', highway_minor: '#45484f',
    highway_major_casing: '#2f3237', highway_major_inner: '#575b64', highway_major_subtle: '#575b64',
    highway_motorway_casing: '#2f3237', highway_motorway_inner: '#666b75', highway_motorway_subtle: '#666b75',
    railway: '#44464c', railway_transit: '#44464c', railway_minor: '#44464c',
  },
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
export function quietStyle(style, palette = 'light') {
  const tint = TINTS[palette] || TINTS.light;
  const layers = (style.layers || []).filter(layer => layer.type !== 'symbol').map(layer => {
    let paint = layer.paint || {};
    if ('fill-pattern' in paint) {
      const { 'fill-pattern': _, ...rest } = paint;
      paint = { ...rest, 'fill-color': tint.park, 'fill-opacity': rest['fill-opacity'] ?? 0.6 };
    }
    const colour = tint[layer.id];
    const key = { background: 'background-color', fill: 'fill-color', line: 'line-color' }[layer.type] || null;
    if (colour && key) paint = { ...paint, [key]: colour };
    return paint === layer.paint ? layer : { ...layer, paint };
  });
  const sources = Object.fromEntries(Object.entries(style.sources || {}).map(([id, source]) => [id, { ...source, attribution: '' }]));
  const { sprite, glyphs, ...rest } = style;
  return { ...rest, sources, layers };
}

// Esri World Imagery through ArcGIS Location Platform, with the site's key
// (set on the server as ARCGIS_API_KEY and handed over in a meta tag).
export const ESRI_TILES = 'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
// Public USDA NAIP imagery, requested as Web Mercator tiles without an API key.
export const NAIP_TILES = 'https://apps.geo.fpac.usda.gov/geo-imagery/rest/services/naip/conus_naip/ImageServer/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&bandIds=0,1,2&f=image';
const NAIP_CREDIT = '<a href="https://naip-usdaonline.hub.arcgis.com/" target="_blank" rel="noopener">Imagery: USDA NAIP</a>';
export const arcgisKey = () => globalThis.document?.querySelector('meta[name="rf-arcgis-key"]')?.content?.trim() || '';
export const USGS_TILES = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
// Esri's own wording (the service's copyrightText), with "Powered by Esri" as it requires.
const ESRI_CREDIT = '<a href="https://www.esri.com/" target="_blank" rel="noopener">Powered by Esri</a> | Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community';
const USGS_CREDIT = '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noopener">USDA, USGS The National Map</a>';
/** Aerial photography under the pills, exactly as photographed, in both themes. */
export const satelliteStyle = (theme, key = arcgisKey()) => ({
  version: 8,
  sources: {
    // USGS first: it needs few tiles (to zoom 16), so it is asked first and
    // never waits behind the main imagery's many.
    usgs: { type: 'raster', tiles: [USGS_TILES], tileSize: 256, maxzoom: 16, attribution: USGS_CREDIT },
    photo: key
      // Esri World Imagery: sub-metre summer photography, to zoom 19 over campus.
      ? { type: 'raster', tiles: [`${ESRI_TILES}?token=${encodeURIComponent(key)}`], tileSize: 256, maxzoom: 19, attribution: ESRI_CREDIT }
      // Natural colour (RGB), with USGS underneath outside the campus area.
      : { type: 'raster', tiles: [NAIP_TILES], tileSize: 256, minzoom: 8, maxzoom: 20, bounds: [-75.6, 38.9, -73.88, 41.36], attribution: NAIP_CREDIT },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': theme === 'dark' ? '#101113' : '#d9d6cf' } },
    { id: 'usgs', type: 'raster', source: 'usgs' },
    { id: 'photo', type: 'raster', source: 'photo', paint: { 'raster-fade-duration': 200 } },
  ],
});

/** Used when the real style cannot load: a plain ground, so the pills still sit in place. */
export const blankStyle = palette => ({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': TINTS[palette]?.background || TINTS.light.background } }] });

/** The tint set for a theme: phones in dark mode get the lighter dark. */
export const paletteFor = (theme, compact) => (theme === 'dark' && compact ? 'dark-phone' : theme);

const fetched = new Map(); // theme -> the provider's style as fetched, for a repaint in another palette
export async function fetchStyle(theme, signal, palette = theme) {
  const response = await fetch(STYLE_URL[theme] || STYLE_URL.light, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error(`Map style returned ${response.status}`);
  const raw = await response.json();
  fetched.set(theme, raw);
  return quietStyle(raw, palette);
}
/** The fetched style in another palette, without asking the network again (null if never fetched). */
export const restyled = (theme, palette) => (fetched.has(theme) ? quietStyle(fetched.get(theme), palette) : null);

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
