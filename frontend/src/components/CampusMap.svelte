<script>
  // The campus map: one MapLibre instance for the life of the view, a
  // text-free basemap (lib/basemap.js) and one native button per building,
  // "CKB · 13", as the only labels. Theme, Map/Satellite and Retry restyle the
  // same instance, so the camera and the pills survive them. Status is honest:
  // a load attempt is ready only once its tiles have loaded without an error.
  import { onMount } from 'svelte';
  import { loadMapLibre, fetchStyle, blankStyle, satelliteStyle, supportsWebGL, status, ATTRIBUTION, paletteFor, restyled } from '../lib/basemap.js';
  import { buildingPoint } from '../lib/geo.js';
  import { buildingBand, freeCount } from '../lib/status.js';
  import { announce } from '../lib/announce.js';

  // fit(): the room the floating bar and panel take now, as padding {top, right, bottom, left}.
  // obstacles(): screen rects of the floating UI over the map (bar, panel), where a pill cannot be tapped.
  let { buildings = [], selected = '', mode = 'map', compact = false, fit = () => ({}), obstacles = () => [], onselect = () => {}, onstatus = () => {} } = $props();
  let container;
  let maplibre = null, map = null, markers = [], credits = null, creditsKind = '';
  /** Credits for what is drawn now: the vector map, the photos, or the plain ground. */
  function setCredits(kind) {
    if (!map || !maplibre || kind === creditsKind) return;
    if (credits) map.removeControl(credits);
    credits = new maplibre.AttributionControl({ compact: false, customAttribution: ATTRIBUTION[kind] });
    map.addControl(credits, 'bottom-right');
    creditsKind = kind;
    requestAnimationFrame(() => declutter()); // the credits' new size moves what pills must avoid
  }
  let current = null, lastState = '', fitted = false;
  let touched = false; // the person has panned or zoomed since the last campus fit
  let missed = false; // a tile failed after the map was ready (panning offline, say)
  let camera = null; // kept across a fresh map (Retry), so the view does not jump
  let failed = $state(false);
  // Tests may shorten the watchdog (window.__rfMapTimeoutMs); people get 12 s.
  const timeoutMs = () => (Number.isFinite(globalThis.__rfMapTimeoutMs) ? globalThis.__rfMapTimeoutMs : 12000);
  const CREDIT_ROOM = 36;
  const dark = () => !!globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const reduced = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function report(state) {
    if (state === 'ready' || state === 'loading') missed = false;
    failed = state === 'unavailable' || state === 'lib-error'; // no map at all: a plain panel colour
    onstatus(status(state));
    if (state !== lastState && state !== 'loading' && state !== 'ready') announce(status(state).message);
    lastState = state;
  }

  const lngLat = b => { const p = buildingPoint(b.building_metadata); return p ? [p[1], p[0]] : null; };

  // ── Pills ──
  // Updated in place whenever the availability changes, whatever the tiles
  // are doing: a pill keeps its element (and keyboard focus), and only
  // buildings that appear or disappear add or remove one.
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
        // The button is MapLibre's to position (its transform); the face inside
        // carries the look and every animation, so the two never fight.
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'map-label';
        button.dataset.code = b.building;
        const face = document.createElement('span');
        face.className = 'face';
        button.append(face);
        m = { button, face, code: b.building, building: b };
        button.addEventListener('click', event => { event.stopPropagation(); onselect(m.building, button); });
        m.marker = new maplibre.Marker({ element: button, anchor: 'center' }).setLngLat(at).addTo(map);
      } else m.marker.setLngLat(at);
      const changed = m.free !== undefined && m.free !== freeCount(b);
      m.building = b;
      m.at = at;
      m.free = freeCount(b);
      m.button.dataset.band = buildingBand(b).kind;
      const text = `${b.building} · ${m.free}`;
      if (m.face.textContent !== text) m.face.textContent = text;
      if (changed && !reduced()) { // a count that moved gives a small nudge
        m.face.classList.remove('bump');
        void m.face.offsetWidth;
        m.face.classList.add('bump');
      }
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
  // Anything over the map (its zoom buttons and credits, the floating bar and
  // panel) is an obstacle too: a pill under one could be focused but never
  // tapped, so it is placed elsewhere or hidden like a colliding one.
  function blockers() {
    if (!container) return [];
    const box = container.getBoundingClientRect();
    const own = [...container.querySelectorAll('.maplibregl-ctrl-group, .maplibregl-ctrl-attrib')].filter(el => getComputedStyle(el).visibility !== 'hidden').map(el => el.getBoundingClientRect());
    return [...own, ...obstacles()].filter(r => r && r.width && r.height)
      .map(r => ({ left: r.left - box.left - 2, right: r.right - box.left + 2, top: r.top - box.top - 2, bottom: r.bottom - box.top + 2 }));
  }
  export function declutter() {
    if (!map) return;
    const order = [...markers].sort((a, b) => (b.code === selected) - (a.code === selected) || b.free - a.free || a.code.localeCompare(b.code));
    const placed = blockers();
    const W = container?.clientWidth || 0, H = container?.clientHeight || 0;
    const hits = r => r.left < 0 || r.top < 0 || r.right > W || r.bottom > H // off the map counts as covered
      || placed.some(p => r.left < p.right && p.left < r.right && r.top < p.bottom && p.top < r.bottom);
    for (const m of order) {
      const w = m.button.offsetWidth, h = m.button.offsetHeight;
      const c = map.project(m.at);
      const spots = [[0, 0], [0, h + 2], [w / 2 + 14, 0], [-(w / 2 + 14), 0], [0, -(h + 2)]];
      let spot = null;
      for (const [dx, dy] of spots) {
        const r = { left: c.x + dx - w / 2 - 2, right: c.x + dx + w / 2 + 2, top: c.y + dy - h / 2 - 2, bottom: c.y + dy + h / 2 + 2 };
        if (!hits(r)) { spot = [dx, dy]; placed.push(r); break; }
      }
      // Every pill, the chosen one too, needs a clear spot on the map to be
      // shown or focusable; the card and the list still name a hidden one.
      const shown = !!spot;
      m.marker.setOffset(spot || [0, 0]);
      m.button.style.visibility = shown ? '' : 'hidden';
      m.button.tabIndex = shown ? 0 : -1;
      if (shown) m.button.removeAttribute('aria-hidden'); else m.button.setAttribute('aria-hidden', 'true');
      m.marker.getElement().style.zIndex = m.code === selected ? '3' : shown ? '2' : '1';
    }
  }

  // ── Camera ──
  function campusBounds() {
    const points = buildings.map(lngLat).filter(Boolean);
    if (!points.length) return null;
    const lngs = points.map(p => p[0]), lats = points.map(p => p[1]);
    return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
  }
  /** Padding that always leaves a usable window, however small the screen. */
  function padding() {
    const p = { top: 24, right: 24, bottom: 24, left: 24, ...fit() };
    // Room for the credits, the same for every fit (the plain ground's one line
    // and a provider's two must not frame the campus differently).
    p.bottom += CREDIT_ROOM;
    const w = container?.clientWidth || 0, h = container?.clientHeight || 0;
    const squeeze = (a, b, room) => { const over = a + b - room; return over > 0 ? [a - over * a / (a + b), b - over * b / (a + b)] : [a, b]; };
    [p.top, p.bottom] = squeeze(p.top, p.bottom, Math.max(0, h - 60));
    [p.left, p.right] = squeeze(p.left, p.right, Math.max(0, w - 60));
    return p;
  }
  export function refit(animate = true) {
    const bounds = campusBounds();
    if (!map || !bounds) return;
    // A glide to a building leaves its padding on the camera, and fitBounds
    // would add its own on top; start from none so the fit is exactly this one.
    map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
    map.fitBounds(bounds, { padding: padding(), maxZoom: 17, duration: animate && !reduced() ? 700 : 0 });
    fitted = true;
    touched = false;
  }
  /** Glide to a building, keeping it in the part of the map the panel leaves visible. */
  export function focusBuilding(code, animate = true) {
    const m = markers.find(x => x.code === code);
    if (!map || !m) return;
    map.easeTo({ center: m.at, zoom: Math.max(map.getZoom(), 17), padding: padding(), duration: animate && !reduced() ? 650 : 0, easing: t => 1 - (1 - t) ** 3 });
  }

  /** The first look: the campus, or the building already chosen when the map opened. */
  function frame() {
    refit(false);
    if (selected) focusBuilding(selected, false);
  }

  // ── Loading ──
  // Each attempt owns its state; a newer one (Retry, theme, mode) supersedes it.
  async function load() {
    const attempt = { errored: false, settled: false, controller: new AbortController(), timer: null };
    if (current) { current.controller.abort(); clearTimeout(current.timer); }
    current = attempt;
    const live = () => current === attempt;
    if (globalThis.navigator?.onLine === false) { report('offline'); return; }
    report('loading');
    const settle = state => {
      if (!live() || (attempt.settled && !(attempt.partial && state === 'ready'))) return;
      attempt.settled = true;
      clearTimeout(attempt.timer);
      report(state);
    };
    // The watchdog: with nothing drawn, a timeout (and back to the plain ground);
    // with some imagery drawn (one provider answered), keep it and say it is partial.
    attempt.tiles = 0;
    attempt.theme = dark() ? 'dark' : 'light';
    attempt.palette = paletteFor(attempt.theme, compact); // phones get a lighter dark
    const watchdog = () => {
      if (!live() || (attempt.settled && !attempt.partial)) return;
      clearTimeout(attempt.timer);
      // Some imagery drawn: keep it, say it is partial, and keep listening so a
      // slow provider that catches up still brings the map to ready.
      if (attempt.tiles > 0) { settle('partial'); attempt.partial = true; return; }
      settle('timeout');
      attempt.controller.abort();
      // Nothing drawn: whatever was showing (even the previous view's imagery)
      // gives way to the plain ground and its credits, pills in place.
      if (live() && map) { attempt.cleanup?.(); map.setStyle(blankStyle(attempt.palette)); setCredits('blank'); }
    };
    attempt.timer = setTimeout(watchdog, timeoutMs());
    // Tests can fire the watchdog at a chosen moment instead of racing a timer.
    if (globalThis.__rfMapTestHooks) { globalThis.__rfMapFireWatchdog = watchdog; globalThis.__rfMapTiles = () => (current === attempt ? attempt.tiles : 0); }

    let lib;
    try { lib = maplibre ?? await loadMapLibre(); }
    // The library did not download. Browsers remember a failed import for the
    // life of the page, so only a reload can fetch it again (unlike a missing WebGL,
    // which nothing fixes).
    catch { if (live()) { clearTimeout(attempt.timer); report('lib-error'); } return; }
    if (!live()) return;
    maplibre = lib;
    const theme = attempt.theme;
    attempt.palette = paletteFor(theme, compact); // the layout may have changed while the library downloaded
    // A library that arrives after the watchdog still gets the plain map and
    // the pills, but no provider request: that attempt is over.
    if (!map && !create(lib, theme)) return;
    if (attempt.controller.signal.aborted) return;

    // The basemap: satellite needs no style request; the vector style is fetched.
    let style = null;
    if (mode === 'satellite') style = satelliteStyle(theme);
    else {
      try { style = await fetchStyle(theme, attempt.controller.signal, attempt.palette); }
      catch { /* a failed or timed-out style: the plain ground stays, the pills with it */ }
    }
    if (!live() || attempt.controller.signal.aborted) return;
    if (!style) { map.setStyle(blankStyle(attempt.palette)); setCredits('blank'); attempt.cleanup?.(); settle(attempt.settled ? lastState : 'base-error'); return; }
    // Credits follow the view: the vector map's providers, or the imagery's own line.
    setCredits(mode === 'satellite' ? 'satellite' : 'map');

    // Ready only once this style's tiles have all loaded, with no error on the
    // way, and at least one of them with something to draw: MapLibre counts a
    // 404 tile as loaded but empty (and stays quiet, to fall back to a parent),
    // so an all-missing basemap would otherwise look ready. Over campus every
    // real vector tile has buildings; a raster tile counts once it has an image. A style without tile sources (a plain
    // ground) needs none. The listeners go on before the style, so a quick one is not missed.
    const tiled = Object.values(style.sources || {}).some(s => s.type === 'vector' || s.type === 'raster');
    const kinds = Object.fromEntries(Object.entries(style.sources || {}).map(([id, src]) => [id, src.type]));
    const drawable = e => (kinds[e.sourceId] === 'vector' ? Object.keys(e.tile.buckets || {}).length > 0 : kinds[e.sourceId] === 'raster');
    const onData = e => { if (live() && e.tile && e.tile.state === 'loaded' && drawable(e)) attempt.tiles++; };
    const onError = () => { if (live()) { attempt.errored = true; settle('base-error'); } };
    const onIdle = () => {
      if (!live() || (attempt.settled && !attempt.partial) || !attempt.styled) return;
      if (attempt.errored || !map.isStyleLoaded() || !map.areTilesLoaded()) return;
      settle(!tiled || attempt.tiles > 0 ? 'ready' : 'base-error');
    };
    map.on('sourcedata', onData);
    map.on('error', onError);
    map.on('idle', onIdle);
    attempt.cleanup = () => { map?.off('sourcedata', onData); map?.off('error', onError); map?.off('idle', onIdle); };
    map.setStyle(style, { diff: false });
    attempt.styled = true;
    map.once('styledata', () => map?.triggerRepaint()); // an idle event follows the new style's first frame
    attempt.controller.signal.addEventListener('abort', () => attempt.cleanup?.(), { once: true });
  }

  function create(lib, theme) {
    try {
      map = new lib.Map({
        container, style: blankStyle(paletteFor(theme, compact)), attributionControl: false, maxZoom: 19, minZoom: 12,
        dragRotate: false, pitchWithRotate: false, touchPitch: false, center: [-74.1779, 40.7424], zoom: 15.5,
        fadeDuration: reduced() ? 0 : 300,
      });
    } catch { map = null; report('unavailable'); return false; }
    map.touchZoomRotate.disableRotation();
    if (globalThis.__rfMapTestHooks) globalThis.__rfMap = map;
    map.addControl(new lib.NavigationControl({ showCompass: false }), 'bottom-left');
    setCredits('blank');
    // Credits wrap and change size (a new view, a resize): pills re-place around them.
    const corner = container.querySelector('.maplibregl-ctrl-bottom-right');
    if (corner) { const ro = new ResizeObserver(() => declutter()); ro.observe(corner); map.once('remove', () => ro.disconnect()); }

    // A tile that fails once the map is ready (a provider hiccup, or panning
    // offline) leaves a hole MapLibre never fills again: say so, with Retry, and
    // fill it by itself when the connection comes back.
    map.on('error', () => {
      if (lastState !== 'ready' && lastState !== 'partial') return;
      missed = true;
      if (lastState === 'ready') report('partial');
    });
    map.on('moveend', declutter);
    map.on('resize', declutter);
    // A move the person made (not a fit or glide of ours) leaves the camera theirs.
    map.on('movestart', e => { if (e.originalEvent) touched = true; });
    // Fonts that arrive after the first fit change every pill's size: an
    // untouched campus view is fitted again so it frames what Back will frame.
    const settleFonts = () => { if (!map) return; if (fitted && !touched && !selected) refit(false); else declutter(); };
    document.fonts?.ready?.then(settleFonts);
    document.fonts?.addEventListener?.('loadingdone', settleFonts);
    map.once('remove', () => document.fonts?.removeEventListener?.('loadingdone', settleFonts));
    // Pills and camera do not wait for any provider: they are there from the
    // first frame, whatever the basemap does (stalls, fails, switches).
    draw();
    if (camera) { map.jumpTo(camera); camera = null; }
    else if (!fitted && buildings.length) frame();
    return true;
  }

  /** The map and its pills gone, ready for a new one (leaving the tab, or a fresh Retry). */
  function teardown() {
    if (current) { current.controller.abort(); clearTimeout(current.timer); }
    current = null;
    map?.remove(); map = null; markers = []; credits = null; creditsKind = '';
  }

  onMount(() => {
    if (!supportsWebGL()) { report('unavailable'); return; }
    load();
    // Back online: retry what failed, including tiles that failed while the
    // person panned offline (MapLibre does not ask for a failed tile again).
    const online = () => { if (['offline', 'base-error', 'timeout'].includes(lastState) || missed) load(); };
    const offline = () => { if (lastState !== 'ready') report('offline'); };
    const scheme = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    const restyle = () => load(); // the latest theme, on the same map
    addEventListener('online', online);
    addEventListener('offline', offline);
    scheme?.addEventListener?.('change', restyle);
    return () => {
      teardown();
      removeEventListener('online', online); removeEventListener('offline', offline);
      scheme?.removeEventListener?.('change', restyle);
    };
  });

  $effect(() => { buildings; if (map) { draw(); if (!fitted && buildings.length) frame(); } });
  $effect(() => { mark(selected); });
  let shownMode = null; // the style on screen; set on first run, a later change restyles
  $effect(() => { const next = mode; if (shownMode !== null && next !== shownMode && map) load(); shownMode = next; });
  // Phone or desktop decides the dark palette: crossing over (a window resized, a
  // tablet turned) restyles the vector map in dark mode; satellite is the same either way.
  // Only colours change, so a loaded map is repainted in place (a diffed style:
  // same sources, no tiles dropped); anything else gets a fresh load.
  let shownCompact = null;
  $effect(() => {
    const next = compact;
    if (shownCompact !== null && next !== shownCompact && map && mode === 'map' && dark()) {
      const palette = paletteFor('dark', next);
      const style = current?.settled && current.theme === 'dark' && ['ready', 'partial'].includes(lastState) ? restyled('dark', palette) : null;
      if (style) { map.setStyle(style, { diff: true }); current.palette = palette; } else load();
    }
    shownCompact = next;
  });
  export function retry() {
    // Nothing drawn at all: the map itself may be stuck (a tile worker that never
    // started stays dead for as long as its map lives), so start a new one where
    // this one was looking. With some imagery drawn, the same map tries again.
    if (map && !(current?.tiles > 0)) {
      camera = { center: map.getCenter(), zoom: map.getZoom(), padding: map.getPadding() }; // padding: a chosen building stays clear of its card
      teardown();
    }
    load();
    return true;
  }
</script>

<div class="map" bind:this={container} class:failed></div>

<style>
  .map { position: absolute; inset: 0; }
  .failed { background: var(--surface-2); }
</style>
