<script>
  // The campus map: a text-free MapLibre basemap (lib/basemap.js) and one
  // native button per building, "CKB · 13", as the only labels. Status is
  // honest: loading, ready, offline, failed or timed out, each with words, and
  // the building list is always the way that never needs the map.
  import { onMount } from 'svelte';
  import { loadMapLibre, fetchStyle, blankStyle, supportsWebGL, status, ATTRIBUTION } from '../lib/basemap.js';
  import { buildingPoint } from '../lib/geo.js';
  import { buildingBand, freeCount } from '../lib/status.js';
  import { announce } from '../lib/announce.js';

  // fit: room the floating panel and bar take, as fitBounds padding {top, right, bottom, left}.
  let { buildings = [], selected = '', fit = {}, onselect = () => {}, onstatus = () => {} } = $props();
  let container;
  let maplibre = null, map = null, markers = [];
  let attempt = 0, timer = null, controller = null, lastState = '';
  let failed = $state(false);
  const TIMEOUT_MS = 12000;
  const dark = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches;

  function report(state) {
    if (state === 'base-error' || state === 'timeout' || state === 'unavailable' || state === 'offline') failed = state !== 'offline' || !map;
    else failed = false;
    onstatus(status(state));
    if (state !== lastState && state !== 'loading' && state !== 'ready') announce(status(state).message);
    lastState = state;
  }

  const lngLat = b => { const p = buildingPoint(b.building_metadata); return p ? [p[1], p[0]] : null; };

  // ── Pills ──
  // Updated in place on every refresh: a pill keeps its element (and keyboard
  // focus); only buildings that appear or disappear add or remove one.
  function draw() {
    if (!map || !maplibre) return;
    const byCode = new Map(markers.map(m => [m.code, m]));
    const next = [];
    for (const b of buildings) {
      const at = lngLat(b);
      if (!at) continue;
      let m = byCode.get(b.building);
      byCode.delete(b.building);
      if (!m) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'map-label';
        button.dataset.code = b.building;
        m = { button, code: b.building, building: b };
        button.addEventListener('click', event => { event.stopPropagation(); onselect(m.building, button); });
        m.marker = new maplibre.Marker({ element: button, anchor: 'center' }).setLngLat(at).addTo(map);
      } else m.marker.setLngLat(at);
      m.building = b;
      m.at = at;
      m.free = freeCount(b);
      m.button.dataset.band = buildingBand(b).kind;
      const text = `${b.building} · ${m.free}`;
      if (m.button.textContent !== text) m.button.textContent = text;
      // Led by the code, so it is told apart from the list row (named by the building).
      m.button.setAttribute('aria-label', `${b.building} on the map: ${m.free} of ${b.total_rooms} rooms free`);
      next.push(m);
    }
    for (const gone of byCode.values()) gone.marker.remove();
    markers = next;
    mark(selected);
  }

  /** The chosen pill is pressed, drawn first and always shown. */
  function mark(code) {
    for (const m of markers) m.button.setAttribute('aria-pressed', String(m.code === code));
    declutter();
  }

  // Neighbours (FMH and TIER) would print over each other. Place pills chosen
  // first, then most free; a pill that would overlap tries below, right and
  // left of its point, and is hidden (and out of the tab order) if none fit.
  // Positions come from map.project at a settled camera, never mid-animation.
  function declutter() {
    if (!map) return;
    const order = [...markers].sort((a, b) => (b.code === selected) - (a.code === selected) || b.free - a.free || a.code.localeCompare(b.code));
    const placed = [];
    const hits = r => placed.some(p => r.left < p.right && p.left < r.right && r.top < p.bottom && p.top < r.bottom);
    for (const m of order) {
      const w = m.button.offsetWidth, h = m.button.offsetHeight;
      const c = map.project(m.at);
      const spots = [[0, 0], [0, h + 2], [w / 2 + 14, 0], [-(w / 2 + 14), 0], [0, -(h + 2)]];
      let spot = null;
      for (const [dx, dy] of spots) {
        const r = { left: c.x + dx - w / 2 - 2, right: c.x + dx + w / 2 + 2, top: c.y + dy - h / 2 - 2, bottom: c.y + dy + h / 2 + 2 };
        if (!hits(r)) { spot = [dx, dy]; placed.push(r); break; }
      }
      const shown = !!spot || m.code === selected;
      m.marker.setOffset(spot || [0, 0]);
      m.button.style.visibility = shown ? '' : 'hidden';
      m.button.tabIndex = shown ? 0 : -1;
      if (shown) m.button.removeAttribute('aria-hidden'); else m.button.setAttribute('aria-hidden', 'true');
      m.marker.getElement().style.zIndex = m.code === selected ? '3' : shown ? '2' : '1';
    }
  }

  // ── Loading ──
  function campusBounds() {
    const points = buildings.map(lngLat).filter(Boolean);
    if (!points.length) return null;
    const lngs = points.map(p => p[0]), lats = points.map(p => p[1]);
    return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
  }
  const padding = () => ({ top: 24, right: 24, bottom: 24, left: 24, ...fit });

  async function load() {
    const mine = ++attempt;
    clearTimeout(timer);
    controller?.abort();
    if (globalThis.navigator?.onLine === false) { report('offline'); return; }
    report('loading');
    controller = new AbortController();
    timer = setTimeout(() => { if (mine === attempt) { controller?.abort(); report('timeout'); } }, TIMEOUT_MS);
    const theme = dark() ? 'dark' : 'light';
    let lib;
    try { lib = await loadMapLibre(); }
    catch { if (mine === attempt) { clearTimeout(timer); report('unavailable'); } return; }
    if (mine !== attempt) return;
    maplibre = lib;
    // A style that cannot load still gets a map: a plain ground with the pills
    // in place, said to be a failure, with Retry.
    let style = null;
    try { style = await fetchStyle(theme, controller.signal); }
    catch (error) { if (mine !== attempt || (error?.name === 'AbortError' && lastState === 'timeout')) return; }
    if (mine !== attempt) return;
    const failedStyle = !style;
    try {
      map?.remove();
      markers = [];
      const bounds = campusBounds();
      map = new lib.Map({
        container, style: style || blankStyle(theme), attributionControl: false, maxZoom: 19, minZoom: 12, dragRotate: false, pitchWithRotate: false,
        touchPitch: false, cooperativeGestures: false,
        ...(bounds ? { bounds, fitBoundsOptions: { padding: padding(), maxZoom: 17 } } : { center: [-74.1779, 40.7424], zoom: 16 }),
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new lib.NavigationControl({ showCompass: false }), 'bottom-left');
      map.addControl(new lib.AttributionControl({ compact: false, customAttribution: ATTRIBUTION }), 'bottom-right');
      map.on('error', () => { if (mine === attempt && lastState !== 'ready') { clearTimeout(timer); report('base-error'); } });
      map.once('load', () => {
        if (mine !== attempt) return;
        clearTimeout(timer);
        draw();
        report(failedStyle ? 'base-error' : 'ready');
      });
      map.on('moveend', declutter);
      map.on('resize', declutter);
    } catch {
      if (mine !== attempt) return;
      clearTimeout(timer);
      report('unavailable');
    }
  }

  onMount(() => {
    if (!supportsWebGL()) { failed = true; report('unavailable'); return; }
    load();
    const online = () => { if (lastState === 'offline' || lastState === 'base-error' || lastState === 'timeout') load(); };
    const offline = () => { if (lastState !== 'ready') report('offline'); };
    const scheme = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    const restyle = () => { if (lastState === 'ready') load(); };
    addEventListener('online', online);
    addEventListener('offline', offline);
    scheme?.addEventListener?.('change', restyle);
    return () => {
      attempt++; clearTimeout(timer); controller?.abort();
      removeEventListener('online', online); removeEventListener('offline', offline);
      scheme?.removeEventListener?.('change', restyle);
      map?.remove(); map = null;
    };
  });

  $effect(() => { buildings; if (map?.loaded()) draw(); });
  $effect(() => { mark(selected); });
  export function retry() { load(); return true; }
</script>

<div class="map" bind:this={container} class:failed></div>

<style>
  .map { position: absolute; inset: 0; }
  .failed { background: var(--surface-2); }
</style>
