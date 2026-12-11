const { test, expect } = require('./fixtures');
const { buildingPanel } = require('./helpers');

// The Campus tab: the map and the building list together. The basemap style
// is OpenFreeMap's; tests serve a plain one (no sources, so no tile requests)
// and never contact the real service.
const STYLE = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eeeeee' } }] };
const style = route => route.fulfill({ json: STYLE });
const STYLES = 'https://tiles.openfreemap.org/**';

const pill = (page, text) => page.locator('.map-wrap .map-label', { hasText: text });
const ready = page => expect(page.locator('[data-map-state]')).toHaveCount(0);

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
