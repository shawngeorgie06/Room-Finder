const { test, expect } = require('./fixtures');
const { contract, list, ready, roomRow, filterSheet, settled } = require('./helpers');

// Phones: from choosing a time to a free room, by the list or by the map.
const STYLE = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eeeeee' } }] };
const room = (building, name, minutes, extra = {}) => ({
  building, room: name, floor: 1, empty: true, minutes_until_next: minutes, capacity: 30, matches_requested_window: true,
  available_from_min: 780, available_until_min: minutes === null ? null : 780 + minutes, ...extra,
});
const PLAN = '?view=rooms&day=Monday&at=13:00';
const viewMap = page => page.getByRole('button', { name: 'View map' });
const viewRooms = page => page.getByRole('button', { name: 'View rooms' });
const spans = page => page.getByRole('group', { name: 'Free for' });
const card = page => page.locator('section.building');
const titles = page => page.locator('#rooms-list .title').allTextContents();

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.route('https://tiles.openfreemap.org/**', route => route.fulfill({ json: STYLE }));
});

test('free rooms run from the longest until the next class, saved ones first, each showing that time', async ({ page, appURL }) => {
  await contract(page, { rooms: [room('CKB', '101', 45), room('CKB', '102', 200), room('FMH', '103', null), room('FMH', '104', 90)] });
  await ready(page, appURL, PLAN);
  await expect(page.locator('#rooms-list .title')).toHaveText(['103', '102', '104', '101']);
  await expect(page.locator('#rooms-list .left')).toHaveText(['Rest of day', '3 h 20 min', '1 h 30 min', '45 min']);
  await expect(page.locator('.order')).toHaveText('Longest free first');
  // The figures share one right edge, so they compare down a column.
  const edges = await page.locator('#rooms-list .left').evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().right)));
  expect(new Set(edges).size).toBe(1);
  await expect(roomRow(page, 'FMH', '104')).toHaveAccessibleName(/1 h 30 min until the next class/);
  await page.getByRole('button', { name: 'Save CKB 101' }).click();
  await expect.poll(() => titles(page)).toEqual(['101', '103', '102', '104']);
  await expect(page.locator('.order')).toHaveText('Saved first, then longest free');
});

test('the list and the map hand over the time, the building and keyboard focus', async ({ page, appURL }) => {
  await contract(page, { coordinates: { CKB: { lat: 40.7421, lng: -74.1784 }, FMH: { lat: 40.7424, lng: -74.1773 } } });
  await ready(page, appURL, `${PLAN}&for=30&building=CKB`);
  await viewMap(page).focus();
  await page.keyboard.press('Enter');
  await expect(card(page).locator('h2')).toContainText('CKB Hall');
  await expect(viewRooms(page)).toBeFocused();
  await expect(page).toHaveURL(/day=Monday/);
  await expect(page).toHaveURL(/at=13(%3A|:)00/);
  await expect(spans(page).getByRole('button', { name: '30m+' })).toHaveAttribute('aria-pressed', 'true');
  // Another building's card, and back: the list is now that building's.
  await card(page).getByRole('button', { name: 'Back to all buildings' }).click();
  await expect(page.locator('[data-focus-key="building:CKB"]')).toBeFocused();
  const label = page.locator('.map-wrap .map-label', { hasText: 'FMH' });
  await expect(label).toBeVisible(); // off the map, and out of the tab order, until the glide back ends
  await label.focus();
  await page.keyboard.press('Enter');
  await expect(card(page).locator('h2')).toContainText('FMH');
  await expect(card(page).locator('h2')).toBeFocused();
  await viewRooms(page).focus();
  await page.keyboard.press('Enter');
  await expect(viewMap(page)).toBeFocused();
  await expect(page).toHaveURL(/building=FMH/);
  await expect(page).toHaveURL(/for=30/);
  await expect(page.locator('#rooms-list .title')).toHaveText(['101']);
});

test('coming back from the map finds the list where it was, unless the time changed', async ({ page, appURL }) => {
  await contract(page, { rooms: Array.from({ length: 40 }, (_, i) => room('CKB', String(100 + i), 200 - i)) });
  await ready(page, appURL, PLAN);
  await page.evaluate(() => window.scrollTo(0, 1500));
  // Rows take their real height only near the screen, so compare the room on it.
  const place = () => page.evaluate(() => {
    const row = [...document.querySelectorAll('#rooms-list li')].find(el => el.getBoundingClientRect().top > 200);
    return [row.dataset.roomKey, Math.round(row.getBoundingClientRect().top)];
  });
  await expect(viewMap(page)).toBeInViewport({ ratio: 1 }); // stays in reach down the list
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const left = await place();
  await viewMap(page).click();
  await expect(viewRooms(page)).toBeFocused();
  await viewRooms(page).click();
  await expect(viewMap(page)).toBeFocused();
  await expect.poll(place).toEqual(left);
  await viewMap(page).click();
  await spans(page).getByRole('button', { name: '30m+' }).click();
  await viewRooms(page).click();
  await expect(viewMap(page)).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('choosing how long updates the list without moving it', async ({ page, appURL }) => {
  const calls = await contract(page);
  await ready(page, appURL, PLAN);
  const top = () => list(page).evaluate(el => Math.round(el.getBoundingClientRect().top));
  const before = await top();
  await spans(page).getByRole('button', { name: '1h+' }).click();
  await expect(page).toHaveURL(/for=60/);
  await expect.poll(() => calls.some(u => u.pathname === '/api/rooms' && u.searchParams.get('for') === '60')).toBe(true);
  await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
  expect(await top()).toBe(before);
});

test('a length that runs past midnight is refused beside the choices', async ({ page, appURL }) => {
  await page.goto(appURL + '?view=rooms&day=Monday&at=23:30');
  await spans(page).getByRole('button', { name: '1h+' }).click();
  await expect(page.getByRole('alert')).toContainText('Only 30 min are left in the day');
  await expect(page).not.toHaveURL(/for=/);
  await spans(page).getByRole('button', { name: '30m+' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('an empty list offers ways out, and focus lands on the new count', async ({ page, appURL }) => {
  await contract(page, { rooms: url => [
    room('CKB', '217', 40, { matches_requested_window: !url.searchParams.has('for') }), room('FMH', '101', null),
  ] });
  await ready(page, appURL, `${PLAN}&for=60&building=CKB`);
  await expect(list(page)).toContainText('No rooms in CKB are free for this time.');
  await list(page).getByRole('button', { name: 'Free for any length' }).click();
  await expect(page.locator('#rooms-count')).toBeFocused();
  await expect(page.locator('#rooms-list .title')).toHaveText(['217']);
  await expect(page).not.toHaveURL(/for=/);

  await ready(page, appURL, `${PLAN}&building=CKB&freeAllDay=1`);
  await expect(list(page)).toContainText('No rooms in CKB stay free for the rest of the day.');
  await list(page).getByRole('button', { name: 'Show all buildings' }).click();
  await expect(page.locator('#rooms-count')).toBeFocused();
  await expect(page.locator('#rooms-list .title')).toHaveText(['101']);

  await ready(page, appURL, `${PLAN}&for=60&building=CKB`);
  await list(page).getByRole('button', { name: 'Change time' }).click();
  await expect(filterSheet(page)).toBeVisible();
});

test('an empty Saved list leads back to free rooms', async ({ page, appURL }) => {
  await contract(page);
  await ready(page, appURL, `${PLAN}&saved=1`);
  await expect(list(page)).toContainText('No saved rooms yet.');
  await list(page).getByRole('button', { name: 'Browse free rooms' }).click();
  await expect(page.locator('#rooms-count')).toBeFocused();
  await expect(page.locator('#rooms-list .title')).toHaveText(['101', '217']);
});

test('a time that is not valid says to change it, and opens the filters', async ({ page, appURL }) => {
  await ready(page, appURL, '?view=rooms&day=Monday&at=99:99', 'invalid');
  await expect(list(page)).toContainText('Change the time above to see rooms.');
  await page.getByRole('button', { name: 'Edit filters' }).click();
  await expect(filterSheet(page)).toBeVisible();
});

for (const [width, height] of [[320, 568], [375, 667], [667, 375], [899, 800]]) {
  test(`at ${width}x${height} the switches fit, are 44px targets, and nothing scrolls sideways`, async ({ page, appURL }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${appURL}${PLAN}&for=30`);
    await expect(page.locator('#rooms-list li').first()).toBeAttached();
    const big = async target => {
      const box = await target.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    };
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const target of [viewMap(page), page.getByRole('button', { name: 'Share' }), ...await spans(page).getByRole('button').all()]) await big(target);
    expect(await sideways()).toBe(0);
    await viewMap(page).click();
    await expect(viewRooms(page)).toBeVisible();
    await settled(page.locator('.panel'));
    await big(viewRooms(page));
    expect(await viewRooms(page).evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })).toBe(true);
    expect(await sideways()).toBe(0);
  });
}

test('a link to one building shows its chip, and desktop leaves switching to the sidebar', async ({ page, appURL }) => {
  await contract(page, { rooms: ['CAB', 'CAMP', 'CKB', 'COLT', 'CTR', 'CULM', 'FMH', 'KUPF', 'TIER', 'WEST'].map(b => room(b, '1', 60)) });
  await ready(page, appURL, `${PLAN}&building=WEST`);
  await expect(page.getByRole('group', { name: 'Building' }).getByRole('button', { pressed: true })).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(viewMap(page)).toBeHidden();
});
