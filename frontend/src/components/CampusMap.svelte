<script>
  // Leaflet through the shared adapter (static/map.js): OSM standard tiles,
  // softened in CSS to a quiet basemap, visible attribution, and honest status
  // when tiles fail. Buildings are pills that carry their free count.
  import { onMount } from 'svelte';
  import { loadLeaflet } from '../lib/maps.js';
  import { buildingPoint } from '../lib/geo.js';
  import { buildingBand, freeCount } from '../lib/status.js';
  import { announce } from '../lib/announce.js';

  let { buildings = [], interactive = true, attribution = null, selected = '', onselect = () => {}, onstatus = () => {} } = $props();
  let container;
  let map = null, L = null, adapter = null, layer = null;
  let failed = $state(false);

  const DOT = { free: '--free-dot', soon: '--soon-dot', busy: '--busy-dot', unknown: '--unknown-dot' };
  const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';

  let labels = [];

  // Neighbouring buildings (FMH and TIER) would print their labels on top of
  // each other. Place labels most-free first; one that would overlap a placed
  // label tries below, right and left of its dot, and is hidden if none fit
  // (the dot stays, and the building list says the same thing).
  const PLACES = ['above', 'below', 'right', 'left'];
  function declutter() {
    const placed = [];
    const hits = r => placed.some(p => r.left < p.right && p.left < r.right && r.top < p.bottom && p.top < r.bottom);
    for (const { el } of labels) {
      el.style.visibility = '';
      let fit = false;
      for (const place of PLACES) {
        el.dataset.place = place;
        const r = el.getBoundingClientRect();
        if (!hits(r)) { placed.push(r); fit = true; break; }
      }
      if (!fit) { el.dataset.place = 'above'; el.style.visibility = 'hidden'; }
    }
  }

  function draw(list) {
    if (!map || !L) return;
    layer?.remove();
    layer = L.layerGroup().addTo(map);
    labels = [];
    for (const b of list) {
      const point = buildingPoint(b.building_metadata);
      if (!point) continue;
      const band = buildingBand(b);
      if (!interactive) { // the preview shows dots only; pills collide at that size
        L.circleMarker(point, { radius: 8, color: cssVar('--surface'), weight: 2, fillColor: cssVar(DOT[band.kind]), fillOpacity: 1, interactive: false }).addTo(layer);
        continue;
      }
      // A pill per building, "CKB · 13": the count is the free rooms for the query on screen.
      const label = document.createElement('span');
      label.className = 'map-label';
      label.dataset.band = band.kind;
      label.dataset.code = b.building;
      label.textContent = `${b.building} · ${freeCount(b)}`;
      const marker = L.marker(point, {
        icon: L.divIcon({ html: label, className: 'map-pin', iconSize: [0, 0] }), keyboard: true, riseOnHover: true,
        alt: `${b.building}, ${freeCount(b)} of ${b.total_rooms} rooms free`,
      }).addTo(layer);
      const el = marker.getElement();
      if (el) { el.setAttribute('role', 'button'); el.setAttribute('aria-label', `${b.building}, ${freeCount(b)} of ${b.total_rooms} rooms free`); }
      marker.on('click', () => onselect(b));
      labels.push({ el: label, free: freeCount(b), code: b.building });
    }
    mark(selected);
    labels.sort((a, b) => b.free - a.free || a.code.localeCompare(b.code));
    declutter();
  }

  onMount(() => {
    let cancelled = false;
    loadLeaflet().then(lib => {
      if (cancelled) return;
      L = lib.L;
      map = L.map(container, interactive ? { zoomControl: false } : {
        attributionControl: false, zoomControl: false, dragging: false, scrollWheelZoom: false,
        doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false,
      }).setView([40.7424, -74.1779], interactive ? 17 : 16);
      const points = Object.fromEntries(buildings.map(b => [b.building, buildingPoint(b.building_metadata)]).filter(([, p]) => p));
      if (Object.keys(points).length) lib.RoomFinderMap.fitToCampus(map, points, interactive ? {} : { padding: [12, 12] });
      let lastState = '';
      adapter = lib.RoomFinderMap.createLayers(L, map, {
        attributionElement: interactive ? undefined : attribution,
        onStatus(status) {
          onstatus(status);
          if (interactive && status.state !== lastState && status.state !== 'loading') {
            lastState = status.state;
            if (status.state !== 'ready') announce(status.message);
          }
        },
      });
      if (interactive) L.control.zoom({ position: 'bottomleft' }).addTo(map);
      draw(buildings);
      map.on('zoomend resize', declutter);
    }).catch(() => { failed = true; onstatus({ state: 'unavailable', message: 'Map unavailable. Use the building list to find rooms.', fallback: true }); });
    return () => { cancelled = true; adapter?.destroy(); map?.remove(); map = null; };
  });

  $effect(() => { draw(buildings); });
  /** Restyle the chosen pill without redrawing the layer. */
  function mark(code) {
    for (const { el } of labels) {
      el.classList.toggle('selected', el.dataset.code === code);
      el.closest('.map-pin')?.classList.toggle('on-top', el.dataset.code === code);
    }
  }
  $effect(() => { mark(selected); });
  export function retry() { return adapter?.retry(); }
</script>

<div class="map" bind:this={container} class:failed inert={!interactive || undefined}></div>

<style>
  .map { position: absolute; inset: 0; }
  .failed { background: var(--surface-2); }
</style>
