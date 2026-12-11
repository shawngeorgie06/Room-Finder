// MapLibre and its stylesheet as one lazy chunk (see loadMapLibre in basemap.js).
import * as maplibre from 'maplibre-gl';
import css from 'maplibre-gl/dist/maplibre-gl.css?inline';

export { maplibre, css };
