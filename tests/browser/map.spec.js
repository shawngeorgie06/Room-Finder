const { test, expect: baseExpect } = require('./fixtures');
// Map readiness waits on tiles, a worker and WebGL; under a loaded suite that
// can take longer than the default 5 s, so map assertions wait up to 12 s.
const expect = baseExpect.configure({ timeout: 12000 });
const { buildingPanel } = require('./helpers');

// The Campus tab: the map and the building list together. The basemap style
// is OpenFreeMap's; tests serve a plain one (no sources, so no tile requests)
// and never contact the real service.
const STYLE = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eeeeee' } }] };
const style = route => route.fulfill({ json: STYLE });
const STYLES = 'https://tiles.openfreemap.org/**';

const pill = (page, text) => page.locator('.map-wrap .map-label', { hasText: text });
const ready = page => expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'ready');

test.describe('campus map', () => {
  test('pills carry free counts and credits; a pill shows the card, the card opens the panel', async ({ page, appURL, externalRequests }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    await expect(pill(page, 'FMH · 0')).toBeVisible();
    for (const href of ['https://openfreemap.org', 'https://www.openstreetmap.org/copyright']) {
      await expect(page.locator(`.maplibregl-ctrl-attrib a[href="${href}"]`)).toBeVisible();
    }
    await pill(page, 'CKB · 2').click();
    const card = page.locator('section.building');
    await expect(card).toContainText('2 open');
    await expect(pill(page, 'CKB · 2')).toHaveAttribute('aria-pressed', 'true');
    // Picking on the map shows the card only; the panel stays closed.
    await expect(buildingPanel(page)).toHaveCount(0);
    await card.getByRole('button', { name: 'All 2 open rooms in CKB' }).click();
    await expect(page.getByRole('dialog', { name: 'Building CKB' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(buildingPanel(page)).toHaveCount(0);
    await expect(card).toContainText('2 open');
    expect(externalRequests).toEqual([]);
  });

  test('opening the panel from the card asks for the building again (invariant 9)', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    let calls = 0, release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/heatmap*', async route => {
      calls++;
      if (calls >= 2) await held;
      await route.fallback();
    });
    await page.goto(appURL);
    await ready(page);
    await pill(page, 'CKB · 2').click();
    const card = page.locator('section.building');
    await expect(card.locator('.bars')).toBeVisible(); // the first heatmap has landed
    await card.getByRole('button', { name: /^All .* in CKB$/ }).click();
    const panel = page.getByRole('dialog', { name: 'Building CKB' });
    await expect(panel).toBeVisible();
    // The kept answer was dropped and the building asked for again; the status
    // line says the panel is still being confirmed until it lands.
    await expect.poll(() => calls).toBe(2);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'refreshing');
    release();
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
    await expect(panel.locator('#building-heatmap .heat')).toBeVisible();
  });

  test('pills are keyboard buttons; focus moves into the card and back to what opened it', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    await pill(page, 'CKB · 2').focus();
    await page.keyboard.press('Enter');
    const card = page.locator('section.building');
    await expect(card.locator('h2')).toBeFocused();
    await card.getByRole('button', { name: 'Back to all buildings' }).click();
    await expect(pill(page, 'CKB · 2')).toBeFocused();
    await expect(pill(page, 'CKB · 2')).toHaveAttribute('aria-pressed', 'false');
    // Space works the same.
    await pill(page, 'FMH · 0').focus();
    await page.keyboard.press(' ');
    await expect(card.locator('h2')).toBeFocused();
    await card.getByRole('button', { name: 'Back to all buildings' }).click();
    await expect(pill(page, 'FMH · 0')).toBeFocused();
    // A list row opens the full panel straight away, and closing it returns to the row.
    const row = page.locator('#buildings-list').getByRole('button', { name: /^Central King Building/ });
    await row.click();
    await expect(page.getByRole('dialog', { name: 'Building CKB' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row).toBeFocused();
  });

  test('quick filters set the window, the counts follow it, and a duration past midnight is refused', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    const spans = page.getByRole('group', { name: 'Free for' });
    await expect(spans.getByRole('button', { name: 'Now' })).toHaveAttribute('aria-pressed', 'true');
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    await spans.getByRole('button', { name: '1h+' }).click();
    await expect(page).toHaveURL(/for=60/);
    await expect(page.locator('#data-status .moment')).toContainText('for 1 h or more');
    await expect(pill(page, 'CKB · 2')).toBeVisible(); // both CKB rooms are free past 2:00
    await spans.getByRole('button', { name: 'All day' }).click();
    await expect(page).toHaveURL(/until=23(%3A|:)59/);
    await expect(page.locator('#data-status .moment')).toContainText('until 11:59 PM');
    await expect(pill(page, 'CKB · 0')).toBeVisible(); // both have a later class
    await spans.getByRole('button', { name: 'Now' }).click();
    await expect(page).not.toHaveURL(/for=|until=/);
    await expect(pill(page, 'CKB · 2')).toBeVisible();

    // A planned 11:30 PM start: the chip that clears the duration says so, and 1h+ cannot cross midnight.
    await page.goto(appURL + '?day=Monday&at=23:30');
    await expect(spans.getByRole('button', { name: 'At start' })).toHaveAttribute('aria-pressed', 'true');
    await spans.getByRole('button', { name: '1h+' }).click();
    await expect(page.getByRole('alert')).toContainText('Only 30 min are left in the day');
    await expect(page).not.toHaveURL(/for=/);
    await spans.getByRole('button', { name: '30m+' }).click();
    await expect(page).toHaveURL(/for=30/);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a failed style says so, keeps the pills and the list, and Retry recovers', async ({ page, appURL }) => {
    let denied = true;
    await page.route(STYLES, route => (denied ? route.fulfill({ status: 403, body: 'Denied' }) : style(route)));
    await page.goto(appURL);
    const note = page.locator('[data-map-state]');
    await expect(note).toHaveAttribute('data-map-state', 'base-error');
    await expect(note).toContainText('building list');
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Building list' }).getByRole('button', { name: /^Central King Building/ })).toBeVisible();
    denied = false;
    await note.getByRole('button', { name: 'Retry map' }).click();
    await ready(page);
    await expect(pill(page, 'CKB · 2')).toBeVisible();
  });

  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 900, height: 768 }]) {
    test(`with a card open at ${viewport.width}px, zoom and credits stay clear and clickable`, async ({ page, appURL }) => {
      await page.setViewportSize(viewport);
      await page.route(STYLES, style);
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await page.goto(appURL);
        await ready(page);
        // On a small phone the pill may sit under the sheet; the keyboard reaches it either way.
        await pill(page, 'CKB · 2').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('section.building')).toBeVisible();
        await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400))); // the sheet's height transition
        for (const selector of ['.maplibregl-ctrl-zoom-in', '.maplibregl-ctrl-zoom-out', '.maplibregl-ctrl-attrib a[href="https://www.openstreetmap.org/copyright"]']) {
          const target = page.locator(selector);
          await expect(target).toBeVisible();
          // The topmost element at the control's centre is the control itself.
          expect(await target.evaluate(el => {
            const r = el.getBoundingClientRect();
            const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return el === top || el.contains(top);
          }), selector).toBe(true);
        }
        // The time bar and the panel never overlap.
        const bar = await page.locator('.bar').boundingBox(), card = await page.locator('.panel').boundingBox();
        expect(bar.y + bar.height <= card.y || card.x + card.width <= bar.x).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      }
    });
  }

  test('links from before the tabs merged open Campus', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    for (const view of ['map', 'buildings']) {
      await page.goto(`${appURL}/?view=${view}`);
      await expect(page.getByRole('heading', { name: 'Campus' })).toBeAttached();
      await expect(page.locator('#buildings-list')).toBeVisible();
      await expect(page).not.toHaveURL(/view=/);
    }
  });

  test('Back within the page brings the filters back in step with the URL', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    const entries = await page.evaluate(() => history.length);
    await page.getByRole('link', { name: 'Skip to content' }).focus();
    await page.keyboard.press('Enter'); // a same-document history entry
    await expect.poll(() => page.evaluate(() => history.length)).toBe(entries + 1);
    await pill(page, 'CKB · 2').click();
    const spans = page.getByRole('group', { name: 'Free for' });
    await spans.getByRole('button', { name: '1h+' }).click();
    await expect(page).toHaveURL(/for=60/);
    await page.goBack();
    await expect(page).not.toHaveURL(/for=60/);
    await expect(spans.getByRole('button', { name: 'Now' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#data-status .moment')).not.toContainText('for 1 h');
  });

  test('says which moment the counts are for, and a failed first load offers Retry', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(`${appURL}/?day=Tuesday&at=13:00`);
    const when = page.locator('#data-status');
    await expect(when.locator('.moment')).toContainText('Planning for Tuesday 1:00 PM');
    await expect(page.locator('.map-wrap .map-label').first()).toBeVisible();
    // Live: the same treatment, and a failure is said and retried, never "Loading" forever.
    let failing = true;
    await page.route('**/api/rooms/all*', route => (failing ? route.fulfill({ status: 503, json: { error: 'down' } }) : route.fallback()));
    await page.goto(appURL);
    await expect(when).toHaveAttribute('data-state', 'error');
    const list = page.getByRole('region', { name: 'Building list' });
    await expect(list).not.toContainText('Loading buildings');
    failing = false;
    await when.getByRole('button', { name: 'Retry' }).click();
    await expect(when).toHaveAttribute('data-state', 'success');
    await expect(when.locator('.moment')).toContainText('Now Monday 1:00 PM');
    await expect(list.getByRole('button', { name: /^Central King Building/ })).toBeVisible();
  });

  test('a request held after picking a quick filter keeps its warning in view', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/rooms/all*', async route => { await held; await route.fallback(); });
    await page.getByRole('group', { name: 'Free for' }).getByRole('button', { name: 'All day' }).click();
    // Until the server answers, the bar says what the counts on screen are.
    await expect(page.locator('#data-status .line')).toBeVisible();
    release();
    await expect(pill(page, 'CKB · 0')).toBeVisible();
    await expect(page.locator('#data-status .line')).toBeHidden();
  });
});

// A style with a real vector source, so worker, tile and failure paths run.
const VECTOR_STYLE = {
  version: 8,
  sources: { omt: { type: 'vector', tiles: ['https://tiles.openfreemap.org/test-tiles/{z}/{x}/{y}.pbf'], maxzoom: 14 } },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#eeeeee' } },
    { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', paint: { 'fill-color': '#dddddd' } },
  ],
};
const vectorStyle = tiles => async route => {
  const url = route.request().url();
  if (url.includes('/test-tiles/')) return tiles(route);
  return route.fulfill({ json: VECTOR_STYLE });
};
// A real Mapbox Vector Tile: one "building" layer holding one square, encoded by hand.
function vectorTile() {
  const varint = n => { const out = []; while (n > 127) { out.push((n & 127) | 128); n >>>= 7; } out.push(n); return out; };
  const field = (num, type) => varint((num << 3) | type);
  const bytes = (num, data) => [...field(num, 2), ...varint(data.length), ...data];
  const zig = n => (n << 1) ^ (n >> 31);
  const geometry = [9, zig(512), zig(512), 26, zig(3072), zig(0), zig(0), zig(3072), zig(-3072), zig(0), 15];
  const packed = geometry.flatMap(varint);
  const feature = [...field(1, 0), ...varint(1), ...field(3, 0), ...varint(3), ...bytes(4, packed)];
  const layer = [...field(15, 0), ...varint(2), ...bytes(1, [...Buffer.from('building')]), ...bytes(2, feature), ...field(5, 0), ...varint(4096)];
  return Buffer.from(bytes(3, layer));
}
const TILE = vectorTile();
const emptyTile = route => route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: TILE });
const missingTile = route => route.fulfill({ status: 404, body: 'Not found' });
const deniedTile = route => route.fulfill({ status: 403, body: 'Denied' });
const state = page => page.locator('[data-map-state]');

test.describe('campus map loading', () => {
  test('vector tiles through the worker: ready when they load, failed and kept failed when denied', async ({ page, appURL }) => {
    let deny = false;
    await page.route(STYLES, vectorStyle(route => (deny ? deniedTile(route) : emptyTile(route))));
    await page.goto(appURL);
    await ready(page);
    deny = true;
    await page.reload();
    await expect(state(page)).toHaveAttribute('data-map-state', 'base-error');
    // The map's own load event must not clear a tile failure.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 800)));
    await expect(state(page)).toHaveAttribute('data-map-state', 'base-error');
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    deny = false;
    await state(page).getByRole('button', { name: 'Retry map' }).click();
    await ready(page);
  });

  test('a stalled style times out with the pills still on the map, and Retry recovers', async ({ page, appURL }) => {
    await page.addInitScript(() => { window.__rfMapTimeoutMs = 1500; });
    let stall = true;
    await page.route(STYLES, async route => { if (stall) return; return style(route); }); // a stalled request never answers
    await page.goto(appURL);
    await expect(state(page)).toHaveAttribute('data-map-state', 'timeout');
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    stall = false;
    await state(page).getByRole('button', { name: 'Retry map' }).click();
    await ready(page);
    await expect(pill(page, 'CKB · 2')).toBeVisible();
  });

  test('a tile worker that failed to start is replaced by Retry', async ({ page, appURL }) => {
    await page.addInitScript(() => { window.__rfMapTimeoutMs = 2500; });
    let block = true, workerRequests = 0;
    await page.route(/maplibre-gl-worker-[\w-]{8}\.mjs$/, route => { workerRequests++; return block ? route.abort() : route.fallback(); });
    await page.route(STYLES, vectorStyle(emptyTile));
    await page.goto(appURL);
    await expect(state(page)).toHaveAttribute('data-map-state', /timeout|base-error/);
    block = false;
    await state(page).getByRole('button', { name: 'Retry map' }).click();
    await ready(page);
    expect(workerRequests).toBeGreaterThanOrEqual(2);
    await expect(pill(page, 'CKB · 2')).toBeVisible();
  });

  test('tiles that failed while panning offline load once the connection is back', async ({ page, appURL }) => {
    await page.addInitScript(() => { window.__rfMapTestHooks = true; });
    let down = false, failed = 0, after = 0;
    await page.route(STYLES, vectorStyle(route => {
      if (down) { failed++; return route.abort('internetdisconnected'); }
      after++;
      return emptyTile(route);
    }));
    await page.goto(appURL);
    await ready(page);
    down = true;
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    // Far enough east that every tile on screen is new.
    await page.evaluate(() => window.__rfMap.jumpTo({ center: [-74.05, 40.7424], zoom: 13 }));
    await expect.poll(() => failed).toBeGreaterThan(0);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    down = false;
    after = 0;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => after).toBeGreaterThan(0);
    await ready(page);
    // Every tile on screen drawn, none left failed.
    const tilesIn = state => page.evaluate(s => Object.values(window.__rfMap.style.tileManagers).flatMap(m => m._inViewTiles.getAllTiles()).filter(t => t.state === s).length, state);
    await expect.poll(() => tilesIn('errored')).toBe(0);
    expect(await tilesIn('loaded')).toBeGreaterThan(0);
  });

  test('a tile the provider fails after the map is ready says partial, and Retry fills it', async ({ page, appURL }) => {
    await page.addInitScript(() => { window.__rfMapTestHooks = true; });
    let down = false;
    await page.route(STYLES, vectorStyle(route => (down ? route.fulfill({ status: 503, body: 'Busy' }) : emptyTile(route))));
    await page.goto(appURL);
    await ready(page);
    down = true;
    await page.evaluate(() => window.__rfMap.jumpTo({ center: [-74.05, 40.7424], zoom: 13 }));
    await expect(state(page)).toHaveAttribute('data-map-state', 'partial');
    down = false;
    await state(page).getByRole('button', { name: 'Retry map' }).click();
    await ready(page);
    const errored = () => page.evaluate(() => Object.values(window.__rfMap.style.tileManagers).flatMap(m => m._inViewTiles.getAllTiles()).filter(t => t.state === 'errored').length);
    await expect.poll(errored).toBe(0);
  });

  test('a fresh Retry with a card open keeps the building clear of the card', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 900, height: 650 });
    await page.addInitScript(() => { window.__rfMapTestHooks = true; });
    let denied = true;
    await page.route(STYLES, route => (denied ? route.fulfill({ status: 403, body: 'Denied' }) : style(route)));
    await page.goto(appURL);
    await expect(state(page)).toHaveAttribute('data-map-state', 'base-error');
    await pill(page, 'CKB · 2').click();
    await expect(page.locator('section.building')).toBeVisible();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
    const before = await page.locator('.map-label[data-code="CKB"]').boundingBox();
    denied = false;
    await state(page).getByRole('button', { name: 'Retry map' }).click();
    await ready(page);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
    const after = await page.locator('.map-label[data-code="CKB"]').boundingBox();
    expect(Math.abs(after.x - before.x)).toBeLessThan(4);
    expect(Math.abs(after.y - before.y)).toBeLessThan(4);
    const panel = await page.locator('.panel').boundingBox();
    expect(after.x).toBeGreaterThan(panel.x + panel.width);
  });

  test('starting offline requests nothing and says so; reconnecting makes one attempt', async ({ page, appURL }) => {
    let styleRequests = 0;
    await page.route(STYLES, route => { styleRequests++; return style(route); });
    // The page believes it is offline from the start (the network itself stays up for the shell).
    await page.addInitScript(() => {
      window.__offline = true;
      Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !window.__offline });
    });
    await page.goto(appURL);
    await expect(state(page)).toHaveAttribute('data-map-state', 'offline');
    await expect(page.getByRole('region', { name: 'Building list' })).toBeAttached();
    expect(styleRequests).toBe(0);
    await page.evaluate(() => { window.__offline = false; window.dispatchEvent(new Event('online')); });
    await ready(page);
    expect(styleRequests).toBe(1);
  });

  test('a map library that failed to download offers a reload, which brings it with its own stylesheet', async ({ page, appURL }) => {
    let fail = true, requests = 0;
    await page.route(/\/assets\/maplibre-[\w-]{8}\.js$/, route => { requests++; return fail ? route.abort() : route.fallback(); });
    await page.route(STYLES, style);
    await page.goto(appURL + '?day=Monday&at=11:00');
    await expect(state(page)).toHaveAttribute('data-map-state', 'lib-error');
    fail = false;
    await state(page).getByRole('button', { name: 'Reload page' }).click();
    await ready(page);
    await expect(page).toHaveURL(/at=11/); // the same view after the reload
    expect(requests).toBeGreaterThanOrEqual(2);
    await expect(page.locator('style[data-maplibre]')).toHaveCount(1);
    expect(await page.locator('.map-label').first().evaluate(el => getComputedStyle(el).position)).toBe('absolute');
    // Back after leaving: one stylesheet still, pills still placed.
    await page.getByRole('button', { name: 'Rooms', exact: true }).first().click();
    await page.getByRole('button', { name: 'Campus', exact: true }).first().click();
    await ready(page);
    await expect(page.locator('style[data-maplibre]')).toHaveCount(1);
  });

  test('leaving the tab mid-load cleans up: no map, no late errors', async ({ page, appURL }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route(STYLES, async route => { await held; try { await style(route); } catch { /* abandoned */ } });
    await page.goto(appURL);
    await page.getByRole('button', { name: 'Rooms', exact: true }).first().click();
    await expect(page.locator('.maplibregl-map')).toHaveCount(0);
    release();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
    await expect(page.locator('.maplibregl-map')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('a theme change restyles the same map and keeps the camera', async ({ page, appURL }) => {
    const themes = [];
    await page.route(STYLES, route => { themes.push(new URL(route.request().url()).pathname); return style(route); });
    await page.goto(appURL);
    await ready(page);
    await pill(page, 'CKB · 2').click(); // the camera glides to CKB
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
    const where = () => pill(page, 'CKB · 2').evaluate(el => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; });
    const before = await where();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => themes.at(-1)).toBe('/styles/dark');
    await ready(page);
    expect(await page.locator('.maplibregl-map').count()).toBe(1);
    expect(await where()).toEqual(before);
  });

  test('satellite view without a key: USDA NAIP photos over USGS, its own credits, remembered on this device', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
    let imagery = 0, state = 0;
    // No ArcGIS key here: USDA's photos for the campus, USGS underneath for any gap.
    await page.route('https://apps.geo.fpac.usda.gov/**', route => { state++; return route.fulfill({ contentType: 'image/png', body: PIXEL }); });
    await page.route('https://basemap.nationalmap.gov/**', route => { imagery++; return route.fulfill({ contentType: 'image/png', body: PIXEL }); });
    await page.goto(appURL);
    await ready(page);
    const modes = page.getByRole('group', { name: 'Map style' });
    await modes.getByRole('button', { name: 'Satellite' }).click();
    await expect(modes.getByRole('button', { name: 'Satellite' })).toHaveAttribute('aria-pressed', 'true');
    await ready(page);
    expect(state).toBeGreaterThan(0);
    expect(imagery).toBeGreaterThan(0);
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('USDA NAIP');
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('USGS');
    await expect(page.locator('.maplibregl-ctrl-attrib')).not.toContainText('OpenFreeMap');
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('group', { name: 'Map style' }).getByRole('button', { name: 'Satellite' })).toHaveAttribute('aria-pressed', 'true');
    await modes.getByRole('button', { name: 'Map' }).click();
    await ready(page);
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenFreeMap');
  });

  test('pills follow a filter change even while tiles are still loading', async ({ page, appURL }) => {
    let hold = false, release, heldRequests = 0;
    const held = new Promise(resolve => { release = resolve; });
    await page.route(STYLES, vectorStyle(async route => { if (hold) { heldRequests++; await held; } return emptyTile(route); }));
    await page.goto(appURL);
    await ready(page);
    hold = true;
    await page.locator('.maplibregl-ctrl-zoom-in').click(); // new tiles, held
    await expect.poll(() => heldRequests).toBeGreaterThan(0);
    await page.getByRole('group', { name: 'Free for' }).getByRole('button', { name: 'All day' }).click();
    // After zooming in CKB may sit off-screen (hidden); its count still follows.
    await expect(page.locator('.map-label[data-code="CKB"]')).toHaveText('CKB · 0');
    // A theme change with tiles still held restyles the same map element.
    const element = await page.locator('.maplibregl-map').elementHandle();
    const darkStyle = page.waitForRequest(r => r.url().endsWith('/styles/dark'));
    await page.emulateMedia({ colorScheme: 'dark' });
    await darkStyle;
    await expect(page.locator('.map-label[data-code="CKB"]')).toHaveText('CKB · 0');
    release();
    await ready(page);
    expect(await element.evaluate(el => el.isConnected)).toBe(true);
    expect(await page.locator('.maplibregl-map').count()).toBe(1);
  });

  test('a basemap whose every tile is missing is a failure, not ready', async ({ page, appURL }) => {
    await page.route(STYLES, vectorStyle(missingTile));
    await page.goto(appURL);
    await expect(state(page)).toHaveAttribute('data-map-state', 'base-error');
    await page.locator('.maplibregl-ctrl-zoom-in').click(); // a repaint must not turn it ready
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 800)));
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'base-error');
    await expect(page.locator('.map-label[data-code="CKB"]')).toHaveText('CKB · 2');
  });

  test('a stalled first satellite load keeps every pill, times out, and Retry recovers', async ({ page, appURL }) => {
    await page.addInitScript(() => { window.__rfMapTimeoutMs = 1500; try { localStorage.setItem('rf_map_mode', 'satellite'); } catch {} });
    let stall = true;
    const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
    for (const host of ['https://apps.geo.fpac.usda.gov/**', 'https://basemap.nationalmap.gov/**']) {
      await page.route(host, async route => { if (stall) return; return route.fulfill({ contentType: 'image/png', body: PIXEL }); });
    }
    await page.goto(appURL);
    await expect(state(page)).toHaveAttribute('data-map-state', 'timeout');
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    expect(await page.locator('.map-label').count()).toBeGreaterThanOrEqual(3);
    stall = false;
    await page.evaluate(() => { window.__rfMapTimeoutMs = 12000; });
    await state(page).getByRole('button', { name: 'Retry map' }).click();
    await ready(page);
  });

  for (const stalled of ['https://apps.geo.fpac.usda.gov/**', 'https://basemap.nationalmap.gov/**']) {
    test(`satellite with one provider stalled (${new URL(stalled.replace('/**', '/')).host}) keeps the imagery that did load and says it is partial`, async ({ page, appURL }) => {
      // The watchdog is fired by the test once a tile has drawn, not raced against a loaded machine.
      await page.addInitScript(() => { window.__rfMapTestHooks = true; window.__rfMapTimeoutMs = 600000; try { localStorage.setItem('rf_map_mode', 'satellite'); } catch {} });
      const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
      let served = 0;
      for (const host of ['https://apps.geo.fpac.usda.gov/**', 'https://basemap.nationalmap.gov/**']) {
        await page.route(host, async route => {
          if (host === stalled) return; // never answers
          served++;
          return route.fulfill({ contentType: 'image/png', body: PIXEL });
        });
      }
      await page.goto(appURL);
      await expect.poll(() => page.evaluate(() => window.__rfMapTiles?.() ?? 0)).toBeGreaterThan(0);
      await page.evaluate(() => window.__rfMapFireWatchdog());
      await expect(state(page)).toHaveAttribute('data-map-state', 'partial');
      expect(served).toBeGreaterThan(0);
      // The working layer is still on the map, not swapped for the plain ground.
      expect(await page.locator('.maplibregl-ctrl-attrib').innerText()).toMatch(/NJ Office of GIS|USGS/);
      await expect(pill(page, 'CKB · 2')).toBeVisible();
      await expect(state(page).getByRole('button', { name: 'Retry map' })).toBeVisible();
    });
  }

  test('a partial satellite load becomes ready once the slow provider catches up, and focus moves off Retry', async ({ page, appURL }) => {
    // The watchdog is fired by the test once the fast provider has drawn, not raced.
    await page.addInitScript(() => { window.__rfMapTestHooks = true; window.__rfMapTimeoutMs = 600000; try { localStorage.setItem('rf_map_mode', 'satellite'); } catch {} });
    const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
    let release, usgs = 0;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('https://apps.geo.fpac.usda.gov/**', async route => { await held; try { await route.fulfill({ contentType: 'image/png', body: PIXEL }); } catch { /* abandoned */ } });
    await page.route('https://basemap.nationalmap.gov/**', route => { usgs++; return route.fulfill({ contentType: 'image/png', body: PIXEL }); });
    await page.goto(appURL);
    await expect.poll(() => usgs).toBeGreaterThan(0);
    // Fire the watchdog only once this attempt has counted a drawable tile.
    await expect.poll(() => page.evaluate(() => window.__rfMapTiles?.() ?? 0)).toBeGreaterThan(0);
    await page.evaluate(() => window.__rfMapFireWatchdog());
    await expect(state(page)).toHaveAttribute('data-map-state', 'partial');
    await state(page).getByRole('button', { name: 'Retry map' }).focus();
    release();
    await ready(page);
    await expect(state(page)).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Map style' }).getByRole('button', { name: 'Satellite' })).toBeFocused();
  });

  test('a switch to Map that times out drops the satellite imagery and its credits', async ({ page, appURL }) => {
    await page.addInitScript(() => { window.__rfMapTimeoutMs = 4000; try { localStorage.setItem('rf_map_mode', 'satellite'); } catch {} });
    await satelliteRoutes(page);
    await page.route(STYLES, () => {}); // the vector style never answers
    await page.goto(appURL);
    await ready(page);
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('USDA NAIP');
    await page.getByRole('group', { name: 'Map style' }).getByRole('button', { name: 'Map', exact: true }).click();
    await expect(state(page)).toHaveAttribute('data-map-state', 'timeout');
    await expect(page.locator('.maplibregl-ctrl-attrib')).not.toContainText('USDA NAIP');
    await expect(page.locator('.maplibregl-ctrl-attrib')).not.toContainText('USGS');
    await expect(pill(page, 'CKB · 2')).toBeVisible();
  });

  test('a map library that arrives after the watchdog builds the plain map but asks no provider', async ({ page, appURL }) => {
    await page.addInitScript(() => { window.__rfMapTimeoutMs = 1200; try { localStorage.setItem('rf_map_mode', 'satellite'); } catch {} });
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route(/\/assets\/maplibre-[\w-]{8}\.js$/, async route => { await held; await route.fallback(); });
    let imagery = 0;
    await page.route('https://apps.geo.fpac.usda.gov/**', route => { imagery++; return route.abort(); });
    await page.route('https://basemap.nationalmap.gov/**', route => { imagery++; return route.abort(); });
    await page.goto(appURL);
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'timeout');
    release();
    await expect(pill(page, 'CKB · 2')).toBeVisible();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 800)));
    expect(imagery).toBe(0);
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'timeout');
  });

  test('pill animations never move a pill off its building', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    // Mid entrance animation and mid bump, the button keeps MapLibre's own transform.
    const check = () => page.locator('.map-label').evaluateAll(els => els.every(el => getComputedStyle(el).transform !== 'none' && !el.getAnimations().length));
    expect(await check()).toBe(true);
    await page.getByRole('group', { name: 'Free for' }).getByRole('button', { name: 'All day' }).click();
    await expect(pill(page, 'CKB · 0')).toBeVisible();
    expect(await check()).toBe(true);
  });
});

const shownPills = page => page.locator('.map-label').evaluateAll(els => els.filter(el => getComputedStyle(el).visibility !== 'hidden').map(el => el.dataset.code).sort());
// A shown pill must be tappable over its whole face: centre and all four corners.
const reachable = page => page.locator('.map-label').evaluateAll(els => els.filter(el => getComputedStyle(el).visibility !== 'hidden').map(el => {
  const r = el.querySelector('.face').getBoundingClientRect();
  const points = [[0.5, 0.5], [0.08, 0.2], [0.92, 0.2], [0.08, 0.8], [0.92, 0.8]];
  const ok = points.every(([fx, fy]) => { const top = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy); return !!top && el.contains(top); });
  return [el.dataset.code, ok];
}).filter(([, ok]) => !ok).map(([code]) => code));
// Every focusable pill is shown; nothing hidden, covered or off the map takes a Tab stop.
const strayStops = page => page.locator('.map-label').evaluateAll(els => els.filter(el => el.tabIndex >= 0 && getComputedStyle(el).visibility === 'hidden').map(el => el.dataset.code));
const satelliteRoutes = async page => {
  const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  for (const host of ['https://apps.geo.fpac.usda.gov/**', 'https://basemap.nationalmap.gov/**']) await page.route(host, route => route.fulfill({ contentType: 'image/png', body: PIXEL }));
};

test.describe('campus map return trip', () => {
  for (const [width, height] of [[320, 568], [390, 844]]) for (const mode of ['map', 'satellite']) for (const colorScheme of ['light', 'dark']) {
    test(`back from a building card at ${width}px (${mode}, ${colorScheme}) shows the same pills, all tappable`, async ({ page, appURL }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      await page.addInitScript(m => { try { localStorage.setItem('rf_map_mode', m); } catch {} }, mode);
      await page.route(STYLES, style);
      await satelliteRoutes(page);
      await page.goto(appURL);
      await ready(page);
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
      const before = await shownPills(page);
      expect(before.length).toBeGreaterThan(0);
      expect(await reachable(page)).toEqual([]);
      await pill(page, 'CKB · 2').focus();
      await page.keyboard.press('Enter');
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
      expect(await strayStops(page)).toEqual([]); // nothing off-screen or covered stays tabbable with the card open
      await page.getByRole('button', { name: 'Back to all buildings' }).click();
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 1100)));
      expect(await shownPills(page)).toEqual(before);
      expect(await reachable(page)).toEqual([]);
      expect(await strayStops(page)).toEqual([]);
    });
  }

  test('the chosen pill panned under the sheet is hidden and leaves the tab order', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    await pill(page, 'CKB · 2').focus();
    await page.keyboard.press('Enter');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
    // Pan the map with the keyboard until CKB passes under the sheet. (A pointer
    // drag never ends under the fixtures' frozen clock; arrows pan the same camera.)
    await page.locator('.maplibregl-canvas').focus();
    for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowUp'); await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400))); }
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    const ckb = page.locator('.map-label[data-code="CKB"]');
    const box = await ckb.locator('.face').boundingBox();
    const sheet = await page.locator('.panel').boundingBox();
    expect(box.y + box.height).toBeGreaterThan(sheet.y); // the drag did put it under the sheet
    await expect(ckb).toHaveAttribute('tabindex', '-1');
    await expect(ckb).toHaveAttribute('aria-hidden', 'true');
    expect(await strayStops(page)).toEqual([]);
    expect(await reachable(page)).toEqual([]);
  });

  test('Back with the pill hidden and its row filtered out lands on the Buildings heading', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    // FMH has no free room, so Hide full (on by default) leaves it out of the list.
    await expect(page.locator('#buildings-list')).not.toContainText('Faculty Memorial Hall');
    await pill(page, 'FMH · 0').focus();
    await page.keyboard.press('Enter');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
    await page.locator('.maplibregl-canvas').focus();
    for (let i = 0; i < 5; i++) { await page.keyboard.press('ArrowUp'); await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400))); }
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    await expect(page.locator('.map-label[data-code="FMH"]')).toHaveAttribute('tabindex', '-1');
    await page.getByRole('button', { name: 'Back to all buildings' }).click();
    await expect(page.getByRole('heading', { name: 'Buildings' })).toBeFocused();
  });
});

// Every building on campus, one room each: a crowded map for the return trip.
const ALL_BUILDINGS = ['CAB', 'CAMP', 'CKB', 'COLT', 'CTR', 'CULM', 'DHRH', 'ECEC', 'FENS', 'FMH', 'GITC', 'HUD', 'KUPF', 'MALL', 'ME', 'TIER', 'WEC', 'WEST'];
test.describe('campus map on phones', () => {
  test('dark mode crossing to phone width repaints the loaded map in place, tiles kept', async ({ page, appURL }) => {
    await page.addInitScript(() => { window.__rfMapTestHooks = true; });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 901, height: 800 });
    let hold = false;
    await page.route(STYLES, vectorStyle(async route => { if (hold) return; return emptyTile(route); })); // held tiles never answer
    await page.goto(appURL);
    await ready(page);
    const ground = () => page.evaluate(() => window.__rfMap.getPaintProperty('background', 'background-color'));
    const drawn = () => page.evaluate(() => Object.values(window.__rfMap.style.tileManagers).flatMap(m => m._inViewTiles.getAllTiles()).filter(t => t.state === 'loaded').length);
    const desk = await ground();
    hold = true; // from here no tile loads: what is drawn must be what was already there
    await page.setViewportSize({ width: 899, height: 800 });
    await expect.poll(ground).not.toBe(desk); // the lighter phone palette
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    expect(await drawn()).toBeGreaterThan(0); // the loaded basemap is still on screen
    hold = false;
    await page.setViewportSize({ width: 901, height: 800 });
    await expect.poll(ground).toBe(desk);
  });

  test('a phone on its side with a failed map keeps the building card usable', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.route(STYLES, route => route.fulfill({ status: 503, body: 'Busy' }));
    await page.goto(appURL);
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'base-error');
    await page.locator('.handle').click(); // fold, then pick a building on the map
    await expect.poll(() => page.locator('.panel').evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(44);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400)));
    await pill(page, 'CKB · 2').click();
    await expect(page.locator('section.building')).toBeVisible();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 700)));
    const tappable = locator => locator.evaluate(el => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === top || el.contains(top); });
    const card = page.locator('section.building');
    for (const target of [card.getByRole('button', { name: 'Back to all buildings' }), card.locator('details.counts summary'), card.locator('.b-room').first(), card.getByRole('button', { name: /^All .* in CKB$/ })]) {
      await target.scrollIntoViewIfNeeded();
      expect(await tappable(target)).toBe(true);
    }
  });

  test('focus on Retry follows the warning when a rotation makes the sheet tight', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 414, height: 896 });
    await page.route(STYLES, route => route.fulfill({ status: 503, body: 'Busy' }));
    await page.goto(appURL);
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'base-error');
    await page.locator('[data-map-state]').getByRole('button', { name: 'Retry map' }).focus();
    await page.setViewportSize({ width: 896, height: 414 });
    await expect(page.locator('.map-wrap.tight')).toHaveCount(1);
    await expect(page.locator('[data-map-state]').getByRole('button', { name: 'Retry map' })).toBeFocused();
  });

  for (const mode of ['map', 'satellite']) {
    test(`at 844x390 the open sheet keeps the map, its pills and its credits in use (${mode})`, async ({ page, appURL }) => {
      await page.setViewportSize({ width: 844, height: 390 });
      await page.addInitScript(m => { try { localStorage.setItem('rf_map_mode', m); } catch {} }, mode);
      await satelliteRoutes(page);
      await page.route(STYLES, style);
      await page.goto(appURL);
      await ready(page);
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 700)));
      expect((await shownPills(page)).length).toBeGreaterThan(0);
      expect(await reachable(page)).toEqual([]);
      const credits = page.locator('.maplibregl-ctrl-attrib a[href="/credits"]');
      expect(await credits.evaluate(el => { const r = el.getBoundingClientRect(); return el === document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); })).toBe(true);
    });
  }

  for (const [width, height] of [[844, 390], [568, 320]]) {
    test(`at ${width}x${height} Back lands on something visible: the pill, or its list row`, async ({ page, appURL }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height });
      await page.route(STYLES, style);
      await page.goto(appURL);
      await ready(page);
      await page.locator('.handle').click();
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
      await page.locator('.map-label[data-code="CKB"]').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('section.building h2')).toBeFocused();
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
      await page.getByRole('button', { name: 'Back to all buildings' }).press('Enter');
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
      expect(await page.evaluate(() => {
        const el = document.activeElement;
        return (el?.dataset.code || el?.dataset.focusKey || el?.tagName) + ' ' + getComputedStyle(el).visibility;
      })).toMatch(/^(CKB|building:CKB) visible$/);
    });
  }

  test('focus on Retry follows the warning across the desktop breakpoint, both ways', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 430, height: 932 });
    await page.route(STYLES, route => route.fulfill({ status: 503, body: 'Busy' }));
    await page.goto(appURL);
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'base-error');
    const retry = page.locator('[data-map-state]').getByRole('button', { name: 'Retry map' });
    await retry.focus();
    await page.setViewportSize({ width: 932, height: 430 });
    await expect(page.locator('.float.top [data-map-state]')).toHaveCount(1);
    await expect(retry).toBeFocused();
    await page.setViewportSize({ width: 430, height: 932 });
    await expect(page.locator('.panel [data-map-state]')).toHaveCount(1);
    await expect(retry).toBeFocused();
  });

  test('satellite credits are never off screen while its imagery is on screen', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.addInitScript(() => { try { localStorage.setItem('rf_map_mode', 'satellite'); } catch {} });
    await satelliteRoutes(page);
    await page.goto(appURL);
    await ready(page);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
    const shown = selector => page.locator(selector).evaluate(el => getComputedStyle(el).visibility !== 'hidden');
    // Sheet open, no room for the map: imagery and credits are hidden together.
    expect(await shown('.maplibregl-canvas-container')).toBe(await shown('.maplibregl-ctrl-attrib'));
    await page.locator('.handle').click();
    await expect.poll(() => shown('.maplibregl-canvas-container')).toBe(true);
    expect(await shown('.maplibregl-ctrl-attrib')).toBe(true);
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('USDA NAIP');
  });
});

test.describe('campus map with the site key', () => {
  test.use({ arcgisKey: 'TEST_KEY' });
  test('with the site key, satellite is Esri World Imagery asked with that key', async ({ page, appURL }) => {
    await page.addInitScript(() => { try { localStorage.setItem('rf_map_mode', 'satellite'); } catch {} });
    const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
    const asked = [];
    let nj = 0;
    await page.route('https://ibasemaps-api.arcgis.com/**', route => { asked.push(route.request().url()); return route.fulfill({ contentType: 'image/png', body: PIXEL }); });
    await page.route('https://basemap.nationalmap.gov/**', route => route.fulfill({ contentType: 'image/png', body: PIXEL }));
    await page.route('https://apps.geo.fpac.usda.gov/**', route => { nj++; return route.abort(); });
    await page.goto(appURL);
    await ready(page);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every(url => new URL(url).searchParams.get('token') === 'TEST_KEY')).toBe(true);
    expect(nj).toBe(0);
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('Powered by Esri');
    await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('Vantor, Earthstar Geographics, and the GIS User Community');
  });
});

test.describe('campus map return trip, every building', () => {
  test.use({ fixtureSchedule: [ALL_BUILDINGS.map((building, i) => ({ building, room: String(100 + i), days: [0], time_start: '09:00', time_end: '10:00', capacity: 30, course: `T ${i}`, title: 'x', instructor: 'y', term: 202690 })), { option: true }] });
  test('scrolling a cramped sheet to the bottom does not hide the pills above it', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route(STYLES, route => route.fulfill({ status: 403, body: 'Denied' }));
    await page.route('**/api/schedule-info*', async route => {
      const response = await route.fetch();
      const json = await response.json();
      await route.fulfill({ response, json: { ...json, status: 'stale', semester: 'Spring 2026', expected_semester: 'Fall 2026' } });
    });
    await page.goto(appURL);
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'base-error');
    await expect(page.locator('.map-wrap.tight')).toHaveCount(1);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    const before = await shownPills(page);
    expect(before.length).toBeGreaterThan(0);
    await page.locator('.b-row').last().scrollIntoViewIfNeeded();
    await page.locator('.maplibregl-ctrl-zoom-in').click();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 700)));
    await page.locator('.maplibregl-ctrl-zoom-out').click();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect((await shownPills(page)).length).toBeGreaterThan(0);
    expect(await reachable(page)).toEqual([]);
  });

  for (const [width, height, lateFont] of [[320, 568, false], [390, 844, false], [320, 568, true]]) for (const mode of ['map', 'satellite']) {
    test(`at ${width}px (${mode}${lateFont ? ', font arriving after the first fit' : ''}) Back shows exactly the pills shown before`, async ({ page, appURL }) => {
      await page.setViewportSize({ width, height });
      // The text font held back past the first fit: pills change size once it lands.
      if (lateFont) await page.route(/overpass-latin-wght-normal-[^/]*\.woff2$/, async route => { await new Promise(resolve => setTimeout(resolve, 2500)); await route.fallback(); });
      await page.addInitScript(m => { try { localStorage.setItem('rf_map_mode', m); } catch {} }, mode);
      await page.route(STYLES, style);
      await satelliteRoutes(page);
      await page.goto(appURL);
      await ready(page);
      if (lateFont) await page.evaluate(() => document.fonts.ready);
      await page.evaluate(ms => new Promise(resolve => setTimeout(resolve, ms)), lateFont ? 3000 : 900);
      const before = await shownPills(page);
      expect(before.length).toBeGreaterThan(1);
      const first = page.locator(`.map-label[data-code="${before[0]}"]`);
      await first.focus();
      await page.keyboard.press('Enter');
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
      await page.getByRole('button', { name: 'Back to all buildings' }).click();
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 1100)));
      expect(await shownPills(page)).toEqual(before);
      expect(await reachable(page)).toEqual([]);
    });
  }
});

test.describe('campus map sheet on phones', () => {
  test('a font that lands while the sheet is folded frames the campus as Back will', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route(/overpass-latin-wght-normal-[^/]*\.woff2$/, async route => { await held; await route.fallback(); });
    await page.route(STYLES, style);
    await page.goto(appURL, { waitUntil: 'domcontentloaded' }); // "load" would wait for the held font
    await ready(page);
    await page.locator('.handle').click(); // fold the sheet
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
    release(); // the font lands now
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 800)));
    await page.locator('.handle').click(); // open it again
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
    const before = await shownPills(page);
    expect(before.length).toBeGreaterThan(0);
    await page.locator(`.map-label[data-code="${before[0]}"]`).focus();
    await page.keyboard.press('Enter');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 900)));
    await page.getByRole('button', { name: 'Back to all buildings' }).click();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 1100)));
    expect(await shownPills(page)).toEqual(before);
  });

  for (const [width, height] of [[320, 568], [390, 844]]) {
    test(`at ${width}px a folded sheet with a map failure keeps its handle and style switch in reach of Tab`, async ({ page, appURL }) => {
      await page.setViewportSize({ width, height });
      await page.route(STYLES, route => route.fulfill({ status: 403, body: 'Denied' }));
      await page.goto(appURL);
      await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'base-error');
      await page.locator('.handle').click(); // fold the sheet
      await expect(page.locator('.handle')).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('[data-map-state]')).toHaveCount(0); // the warning waits for the open sheet
      await page.locator('.handle').focus();
      for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
      await expect.poll(() => page.locator('.panel').evaluate(el => el.scrollTop)).toBe(0);
      // Measured together, once the fold has finished moving.
      await expect.poll(() => page.locator('.panel').evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(44);
      const boxes = await page.evaluate(() => {
        const r = el => el.getBoundingClientRect();
        return { panel: r(document.querySelector('.panel')), targets: [r(document.querySelector('.handle')), r(document.querySelector('[role="group"][aria-label="Map style"]'))] };
      });
      for (const box of boxes.targets) {
        expect(box.y).toBeGreaterThanOrEqual(boxes.panel.y - 1);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
      }
      await page.locator('.handle').click(); // open again: the warning is back
      await expect(page.locator('[data-map-state]')).toHaveAttribute('data-map-state', 'base-error');
    });
  }

  test('at 320px the handle and the style switch do not share a tap target', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route(STYLES, style);
    await page.goto(appURL);
    const map = page.getByRole('group', { name: 'Map style' }).getByRole('button', { name: 'Map', exact: true });
    const box = await map.boundingBox();
    for (const fx of [0.04, 0.5, 0.96]) {
      expect(await map.evaluate((el, [x, y]) => { const top = document.elementFromPoint(x, y); return el === top || el.contains(top); }, [box.x + box.width * fx, box.y + box.height / 2])).toBe(true);
    }
    const handle = await page.locator('.handle').boundingBox();
    expect(handle.x + handle.width).toBeLessThanOrEqual(box.x);
  });

  test('pressing Retry hands focus to the map style switch', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let denied = true;
    await page.route(STYLES, route => (denied ? route.fulfill({ status: 403, body: 'Denied' }) : style(route)));
    await page.goto(appURL);
    const retry = page.locator('[data-map-state]').getByRole('button', { name: 'Retry map' });
    await retry.focus();
    denied = false;
    await page.keyboard.press('Enter');
    await expect(page.getByRole('group', { name: 'Map style' }).getByRole('button', { name: 'Map', exact: true })).toBeFocused();
    await ready(page);
    await expect(page.getByRole('group', { name: 'Map style' }).getByRole('button', { name: 'Map', exact: true })).toBeFocused();
  });
});

test.describe('campus map at 320px', () => {
  test('pills are on screen and tappable; with the schedule and the map both failing, zoom and credits stay reachable', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    const target = pill(page, 'CKB · 2');
    const box = await target.boundingBox();
    expect(box.y).toBeGreaterThan(0);
    expect(box.y + box.height).toBeLessThan(568);
    // Every pill on show can be tapped: none sits under the credits, zoom or panels.
    expect(await reachable(page)).toEqual([]);
    await target.click(); // a real pointer tap
    await expect(page.locator('section.building')).toContainText('2 open');

    await page.route(STYLES, route => route.fulfill({ status: 403, body: 'Denied' }));
    await page.route('**/api/rooms/all*', route => route.fulfill({ status: 503, json: { error: 'down' } }));
    await page.goto(appURL + '?day=Monday&at=11:00');
    await expect(state(page)).toHaveAttribute('data-map-state', 'base-error');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
    for (const selector of ['.maplibregl-ctrl-zoom-in', '.maplibregl-ctrl-zoom-out', '.maplibregl-ctrl-attrib a[href="/credits"]']) {
      expect(await page.locator(selector).evaluate(el => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el === top || el.contains(top);
      }), selector).toBe(true);
    }
  });
});

test.describe('quick filters near midnight', () => {
  test.use({ fixtureNow: '2026-10-06T03:59:20.000Z' }); // Monday 23:59 Eastern
  test('All day at 11:59 PM is refused before anything is sent', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
    await page.getByRole('group', { name: 'Free for' }).getByRole('button', { name: 'All day' }).click();
    await expect(page.getByRole('alert')).toContainText('nothing left of the day');
    await expect(page).not.toHaveURL(/until=/);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
  });
});

test.describe('campus map details', () => {
  test('tapping the same quick filter twice sends one request, and a rejection puts the last filter back', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
    const asked = [];
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/rooms/all*', async route => {
      const url = new URL(route.request().url());
      if (!url.searchParams.get('until')) return route.fallback();
      asked.push(url.search);
      await held; // the server answers only after the second tap
      return route.fulfill({ status: 400, json: { error: 'This time window has ended.', error_code: 'window_ended' } });
    });
    const allDay = page.getByRole('group', { name: 'Free for' }).getByRole('button', { name: 'All day' });
    await allDay.click();
    await allDay.click();
    await expect.poll(() => asked.length).toBe(1);
    release();
    await expect(page.getByRole('alert')).toContainText('previous one is back');
    await expect(page).not.toHaveURL(/until=/);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400)));
    expect(asked.length).toBe(1);
  });

  test('at the 900px breakpoint the time bar keeps its width and the style switch wraps', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 900, height: 768 });
    await page.route(STYLES, style);
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.goto(appURL);
      const bar = await page.locator('.bar').boundingBox();
      expect(bar.width).toBeGreaterThan(300);
      // Every quick filter sits inside the bar.
      for (const b of await page.getByRole('group', { name: 'Free for' }).getByRole('button').all()) {
        const r = await b.boundingBox();
        expect(r.x + r.width).toBeLessThanOrEqual(bar.x + bar.width + 0.5);
        expect(r.y + r.height).toBeLessThanOrEqual(bar.y + bar.height + 0.5);
      }
      const modes = await page.getByRole('group', { name: 'Map style' }).boundingBox();
      expect(modes.x + modes.width).toBeLessThanOrEqual(900);
    }
  });

  test('opening the hourly counts at 320px keeps the card button reachable', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    await pill(page, 'CKB · 2').click();
    const card = page.locator('section.building');
    await card.locator('details.counts summary').click();
    await expect(card.locator('details.counts li').first()).toBeVisible();
    const cta = card.getByRole('button', { name: /^All .* in CKB$/ });
    expect(await cta.evaluate(el => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return el === top || el.contains(top);
    })).toBe(true);
  });

  test('a quick-filter error clears when the filters change another way', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL + '?day=Monday&at=23:30');
    await page.getByRole('group', { name: 'Free for' }).getByRole('button', { name: '1h+' }).click();
    await expect(page.getByRole('alert')).toContainText('Only 30 min');
    await page.locator('#data-status .moment').click();
    const sheet = page.getByRole('dialog', { name: 'Time and filters' });
    await sheet.locator('#f-at').fill('20:00');
    await sheet.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/at=20(%3A|:)00/);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('the hourly counts open as text for keyboard and touch', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    await pill(page, 'CKB · 2').click();
    const counts = page.locator('section.building details.counts');
    await expect(counts.locator('li').first()).toBeHidden();
    await counts.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(counts.locator('li')).toHaveCount(14);
    await expect(counts.locator('li').first()).toContainText('8a');
    await expect(counts.locator('li').first()).toContainText('of 2 in use');
  });

  test('the semester notices stay visible on the map bar', async ({ page, appURL }) => {
    await page.route(STYLES, style);
    await page.route('**/api/schedule-info*', async route => {
      const response = await route.fetch();
      const json = await response.json();
      await route.fulfill({ response, json: { ...json, status: 'stale', semester: 'Spring 2026', expected_semester: 'Fall 2026' } });
    });
    await page.goto(appURL);
    await expect(page.locator('.map-wrap .notice.warn')).toContainText('This schedule is for Spring 2026');
    await expect(page.locator('.map-wrap .notice.warn')).toBeVisible();
  });
});

test.describe('campus map, cramped', () => {
  test('at 320px with a stale schedule and a failed map, the building list still has room to use', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route(STYLES, route => route.fulfill({ status: 403, body: 'Denied' }));
    await page.route('**/api/schedule-info*', async route => {
      const response = await route.fetch();
      const json = await response.json();
      await route.fulfill({ response, json: { ...json, status: 'stale', semester: 'Spring 2026', expected_semester: 'Fall 2026' } });
    });
    await page.goto(appURL);
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'base-error');
    await expect(page.locator('.map-wrap .notice.warn')).toBeVisible();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    // The warning sends people to the list, so its rows and the finder must be reachable and tappable.
    for (const target of [page.locator('.finder'), page.locator('.b-row').last()]) {
      await target.scrollIntoViewIfNeeded();
      await expect(target).toBeInViewport();
      expect(await target.evaluate(el => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === top || el.contains(top); })).toBe(true);
    }
    const row = page.locator('.b-row').first();
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport();
    expect(await row.evaluate(el => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === top || el.contains(top); })).toBe(true);
    // Zoom and credits still clear of the sheet.
    for (const selector of ['.maplibregl-ctrl-zoom-in', '.maplibregl-ctrl-attrib a[href="/credits"]']) {
      expect(await page.locator(selector).evaluate(el => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el === top || el.contains(top);
      }), selector).toBe(true);
    }
  });

  test('a phone on its side keeps the sheet above the tabs, and folding it shows the map with its zoom', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    const tappable = locator => locator.evaluate(el => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === top || el.contains(top); });
    expect(await tappable(page.locator('.handle'))).toBe(true);
    const row = page.locator('.b-row').last();
    await row.scrollIntoViewIfNeeded();
    expect(await tappable(row)).toBe(true);
    expect(await page.evaluate(() => scrollY)).toBe(0); // reached inside the sheet, not by scrolling the page
    await page.locator('.handle').click();
    await expect.poll(() => page.locator('.panel').evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(44);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400)));
    for (const selector of ['.maplibregl-ctrl-zoom-in', '.maplibregl-ctrl-zoom-out', '.maplibregl-ctrl-attrib a[href="/credits"]']) expect(await tappable(page.locator(selector)), selector).toBe(true);
    expect(await reachable(page)).toEqual([]);
  });

  test('a phone on its side with every notice showing still has a sheet to use', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.route(STYLES, style);
    await page.route('**/api/schedule-info*', async route => {
      const response = await route.fetch();
      const json = await response.json();
      await route.fulfill({ response, json: { ...json, status: 'current', in_session: false, has_classes_today: false } });
    });
    await page.goto(appURL);
    await expect(page.locator('.map-wrap .notice').first()).toBeAttached();
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    expect(await page.locator('.panel').evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(110);
    const tappable = locator => locator.evaluate(el => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === top || el.contains(top); });
    expect(await tappable(page.locator('.handle'))).toBe(true);
    const row = page.locator('.b-row').last();
    await row.scrollIntoViewIfNeeded();
    expect(await tappable(row)).toBe(true);
    // The notices are not lost: they scroll within the bar.
    const last = page.locator('.map-wrap .float.top .notice').last();
    await last.scrollIntoViewIfNeeded();
    expect(await tappable(last)).toBe(true);
    // Folded: the zoom buttons come out clear of the notices.
    await page.locator('.handle').click();
    await expect.poll(() => page.locator('.panel').evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(44);
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 400)));
    for (const selector of ['.maplibregl-ctrl-zoom-in', '.maplibregl-ctrl-zoom-out']) expect(await tappable(page.locator(selector)), selector).toBe(true);
  });

  test('a short desktop window with every notice and a failed map keeps the building list usable', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 900, height: 400 });
    await page.route(STYLES, route => route.fulfill({ status: 503, body: 'Busy' }));
    await page.route('**/api/schedule-info*', async route => {
      const response = await route.fetch();
      const json = await response.json();
      await route.fulfill({ response, json: { ...json, status: 'current', in_session: false, has_classes_today: false } });
    });
    await page.goto(appURL);
    await expect(page.locator('.map-wrap')).toHaveAttribute('data-map-status', 'base-error');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
    const tappable = locator => locator.evaluate(el => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === top || el.contains(top); });
    for (const target of [page.locator('.finder'), page.locator('.b-row').last()]) {
      await target.scrollIntoViewIfNeeded();
      expect(await tappable(target)).toBe(true);
    }
    await page.locator('.b-row').last().click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('a sheet folded on a phone opens as the full panel when the window widens to desktop', async ({ page, appURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(STYLES, style);
    await page.goto(appURL);
    await ready(page);
    await page.locator('.handle').click();
    await expect(page.locator('.handle')).toHaveAttribute('aria-expanded', 'false');
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect.poll(() => page.locator('.panel').evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(200);
    await page.locator('.b-row').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });
});

test.describe('campus map with neighbouring buildings', () => {
  test.use({ fixtureSchedule: [[
    { building: 'CKB', room: '217', days: [0], time_start: '14:30', time_end: '15:30', capacity: 30, course: 'TEST 101', title: 'A', instructor: 'T', term: 202690 },
    { building: 'FMH', room: '101', days: [0], time_start: '12:30', time_end: '14:00', capacity: 45, course: 'TEST 103', title: 'B', instructor: 'T', term: 202690 },
    { building: 'TIER', room: '106', days: [0], time_start: '09:00', time_end: '10:00', capacity: 40, course: 'TEST 105', title: 'C', instructor: 'T', term: 202690 },
    { building: 'CAB', room: '2020', days: [0], time_start: '09:00', time_end: '10:00', capacity: 60, course: 'TEST 102', title: 'D', instructor: 'T', term: 202690 },
    // "Guttenberg Information Technologies Center": a name long enough to push a phone layout sideways.
    { building: 'GITC', room: '1100', days: [0], time_start: '09:00', time_end: '10:00', capacity: 60, course: 'TEST 106', title: 'E', instructor: 'T', term: 202690 },
  ], { option: true }] });

  async function labelOverlaps(page) {
    return page.locator('.map-wrap').evaluate(wrap => {
      const all = [...wrap.querySelectorAll('.map-label')];
      const shown = all.filter(el => getComputedStyle(el).visibility !== 'hidden' && el.getClientRects().length)
        .map(el => ({ text: el.textContent, r: el.getBoundingClientRect() }));
      const hits = [];
      for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
        const a = shown[i].r, b = shown[j].r;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) hits.push(`${shown[i].text} / ${shown[j].text}`);
      }
      const hiddenFocusable = all.filter(el => getComputedStyle(el).visibility === 'hidden' && el.tabIndex >= 0).length;
      return { hits, count: shown.length, hiddenFocusable };
    });
  }
  const settle = page => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 700)));

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test(`pills never overlap and the page never scrolls sideways at ${viewport.width}px, with a failed style, in both themes`, async ({ page, appURL }) => {
      await page.setViewportSize(viewport);
      await page.route(STYLES, route => route.fulfill({ status: 403, body: 'Denied' }));
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await page.goto(appURL);
        await expect(page.locator('[data-map-state]')).toHaveAttribute('data-map-state', 'base-error');
        await expect(page.locator('.map-wrap .map-label').first()).toBeVisible();
        await settle(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        let result = await labelOverlaps(page);
        expect(result.hits).toEqual([]);
        expect(result.count).toBeGreaterThanOrEqual(3);
        expect(result.hiddenFocusable).toBe(0);
        // Zooming out crowds them more; still no overlap once the camera settles.
        for (let i = 0; i < 2; i++) {
          await page.locator('.maplibregl-ctrl-zoom-out').click();
          await settle(page);
          result = await labelOverlaps(page);
          expect(result.hits).toEqual([]);
          expect(result.hiddenFocusable).toBe(0);
        }
      }
    });
  }
});
