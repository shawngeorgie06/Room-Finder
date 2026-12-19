import { describe, it, expect } from 'vitest';
import { satelliteStyle, quietStyle, paletteFor, blankStyle } from '../src/lib/basemap.js';

describe('satellite imagery', () => {
  it('with a key is Esri World Imagery asked with it; without one, USDA NAIP photos; never dimmed', () => {
    for (const theme of ['light', 'dark']) {
      const keyed = satelliteStyle(theme, 'K1'), open = satelliteStyle(theme, '');
      expect(keyed.sources.photo.tiles[0]).toContain('ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery');
      expect(keyed.sources.photo.tiles[0]).toContain('token=K1');
      expect(keyed.sources.photo.attribution).toContain('Powered by Esri');
      expect(open.sources.photo.tiles[0]).toContain('apps.geo.fpac.usda.gov');
      expect(open.sources.photo.tiles[0]).toContain('bbox={bbox-epsg-3857}');
      expect(open.sources.photo.tiles[0]).toContain('bandIds=0,1,2');
      expect(open.sources.photo.tiles[0]).toContain('format=png32'); // missing pixels must reveal USGS
      expect(open.sources.photo.attribution).toContain('USDA NAIP');
      for (const style of [keyed, open]) {
        expect(style.layers.map(l => l.id)).toEqual(['background', 'usgs', 'photo']);
        for (const layer of style.layers.filter(l => l.type === 'raster')) {
          expect(Object.keys(layer.paint || {}).filter(k => k !== 'raster-fade-duration')).toEqual([]); // no dimming, tint or contrast
        }
      }
    }
  });
});

describe('map palettes', () => {
  const style = {
    version: 8,
    sources: { omt: { type: 'vector', url: 'x' } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#000' } },
      { id: 'highway_minor', type: 'line', source: 'omt', paint: { 'line-color': '#181818' } },
      { id: 'water', type: 'fill', source: 'omt', paint: { 'fill-color': '#111' } },
      { id: 'labels', type: 'symbol', source: 'omt' },
    ],
  };
  it('phones in dark mode get the lighter dark, desktops keep the original', () => {
    expect(paletteFor('dark', true)).toBe('dark-phone');
    expect(paletteFor('dark', false)).toBe('dark');
    expect(paletteFor('light', true)).toBe('light');
  });
  it('the phone dark palette lifts the ground and streets and colours the water', () => {
    const phone = quietStyle(style, 'dark-phone'), desk = quietStyle(style, 'dark');
    const paint = (s, id, key) => s.layers.find(l => l.id === id).paint[key];
    const lum = hex => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
    expect(lum(paint(phone, 'background', 'background-color'))).toBeGreaterThan(lum(paint(desk, 'background', 'background-color')));
    expect(paint(phone, 'highway_minor', 'line-color')).not.toBe('#181818');
    expect(paint(desk, 'highway_minor', 'line-color')).toBe('#181818'); // desktop streets untouched
    expect(phone.layers.some(l => l.type === 'symbol')).toBe(false);
    expect(blankStyle('dark-phone').layers[0].paint['background-color']).toBe(paint(phone, 'background', 'background-color'));
  });
});
