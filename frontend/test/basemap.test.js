import { describe, it, expect } from 'vitest';
import { satelliteStyle, quietStyle, paletteFor, blankStyle } from '../src/lib/basemap.js';

describe('satellite imagery', () => {
  it('is Esri World Imagery over USGS, drawn exactly as photographed in both themes', () => {
    for (const theme of ['light', 'dark']) {
      const style = satelliteStyle(theme);
      expect(style.sources.esri.tiles[0]).toContain('server.arcgisonline.com/ArcGIS/rest/services/World_Imagery');
      expect(style.sources.esri.attribution).toContain('Esri');
      expect(style.layers.map(l => l.id)).toEqual(['background', 'usgs', 'esri']);
      for (const layer of style.layers.filter(l => l.type === 'raster')) {
        const paint = Object.keys(layer.paint || {});
        expect(paint.filter(k => k !== 'raster-fade-duration')).toEqual([]); // no dimming, tint or contrast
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
