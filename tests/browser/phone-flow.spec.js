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
const pill = (page, code) => page.locator('.map-wrap .map-label').filter({ hasText: code });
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

const ended = { status: 400, headers: { 'X-Schedule-Version': 'v1' }, json: { error: 'This time window has ended.', error_code: 'window_ended' } };
const pressed = page => spans(page).locator('[aria-pressed="true"]');

test('a length the server refuses is undone, in the building chosen while it was being checked', async ({ page, appURL }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await contract(page, {
    rooms: [room('CKB', '101', 45), room('FMH', '103', 90)],
    coordinates: { CKB: { lat: 40.7421, lng: -74.1784 }, FMH: { lat: 40.7424, lng: -74.1773 } },
    intercept: async (route, url) => {
      if (url.pathname !== '/api/rooms' || url.searchParams.get('for') !== '60') return false;
      await held;
      await route.fulfill(ended).catch(() => {}); // the first of the two is dropped by the page
      return true;
    },
  });
  await page.emulateMedia({ reducedMotion: 'reduce' }); // no glide back to campus: a tap at a moving label can miss it
  await ready(page, appURL, `${PLAN}&for=30&building=CKB`);
  await viewMap(page).click();
  await card(page).getByRole('button', { name: 'Back to all buildings' }).click();
  await pill(page, 'FMH').click();
  await expect(card(page).locator('h2')).toContainText('FMH');
  await spans(page).getByRole('button', { name: '1h+' }).click();
  await viewRooms(page).click();
  await expect(page).toHaveURL(/for=60/);
  release();
  await expect(page.getByRole('alert').filter({ hasText: 'the previous one is back' })).toBeVisible();
  await expect(pressed(page)).toHaveText('30m+');
  await expect(page).toHaveURL(/building=FMH/);
  await expect(page).toHaveURL(/for=30/);
  await expect(page.locator('#rooms-list .title')).toHaveText(['103']);
});

test('only rooms free for the rest of the day means the same in the list, on the map and in the choices', async ({ page, appURL }) => {
  await contract(page, {
    rooms: [room('CKB', '101', 45), room('CKB', '102', 200), room('CKB', '103', null), room('FMH', '104', 90)],
    coordinates: { CKB: { lat: 40.7421, lng: -74.1784 }, FMH: { lat: 40.7424, lng: -74.1773 } },
  });
  await ready(page, appURL, `${PLAN}&freeAllDay=1`);
  await expect(pressed(page)).toHaveText('All day');
  await expect(page.locator('#rooms-list .title')).toHaveText(['103']);
  await expect(page.locator('.chips .chip')).toHaveText(['All', /CKB\s*1/, /FMH\s*0/]);
  await viewMap(page).click();
  await expect(pressed(page)).toHaveText('All day');
  await expect(page.locator('[data-focus-key="building:FMH"]')).toHaveCount(0); // full buildings are hidden
  await expect(page.locator('[data-focus-key="building:CKB"]')).toHaveAccessibleName(/1 of 3 rooms free/);
  await page.locator('[data-focus-key="building:CKB"]').click();
  const panel = page.getByRole('dialog', { name: 'Building CKB' });
  await expect(panel.locator('.stats')).toContainText('1 free');
  await expect(panel.locator('.floor-title').first()).toContainText('1 free');
  await panel.getByRole('button', { name: 'Close building' }).click();
  await pill(page, 'CKB').click();
  await expect(card(page).getByRole('button', { name: /^Room / })).toHaveCount(1);
  // Another choice replaces it, everywhere.
  await spans(page).getByRole('button', { name: 'At start' }).click();
  await expect(pressed(page)).toHaveText('At start');
  await expect(card(page).getByRole('button', { name: /^Room / })).toHaveCount(3);
  await expect(page).not.toHaveURL(/freeAllDay/);
  await viewRooms(page).click();
  await expect(page.locator('#rooms-list .title')).toHaveText(['103', '102', '101']);
});

test('a refused length brings back only rooms free for the rest of the day', async ({ page, appURL }) => {
  await contract(page, {
    rooms: [room('CKB', '101', 45), room('CKB', '103', null)],
    intercept: async (route, url) => {
      if (url.pathname !== '/api/rooms' || url.searchParams.get('for') !== '60') return false;
      await route.fulfill(ended);
      return true;
    },
  });
  await ready(page, appURL, `${PLAN}&freeAllDay=1`);
  await spans(page).getByRole('button', { name: '1h+' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'the previous one is back' })).toBeVisible();
  await expect(pressed(page)).toHaveText('All day');
  await expect(page).toHaveURL(/freeAllDay=1/);
  await expect(page.locator('#rooms-list .title')).toHaveText(['103']);
});

for (const [width, height] of [[667, 375], [568, 320]]) {
  test(`on its side at ${width}x${height}, focus is never left out of sight when coming back from the map`, async ({ page, appURL }) => {
    await page.setViewportSize({ width, height });
    await contract(page, { rooms: Array.from({ length: 40 }, (_, i) => room('CKB', String(100 + i), 200 - i)) });
    await ready(page, appURL, PLAN);
    const frames = () => page.evaluate(async () => { for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); });
    const clear = () => page.evaluate(() => {
      const focus = document.activeElement.getBoundingClientRect();
      return focus.height > 0 && focus.top >= document.querySelector('.topbar').getBoundingClientRect().bottom
        && focus.bottom <= document.querySelector('.tabbar').getBoundingClientRect().top;
    });
    await viewMap(page).focus();
    await page.keyboard.press('Enter');
    await expect(viewRooms(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(viewMap(page)).toBeVisible();
    await frames(); // the return settles over two frames
    await expect(viewMap(page)).toBeFocused(); // it was in sight, so it keeps focus
    await expect.poll(clear).toBe(true);
    // Left far down the list: the button has scrolled away, so a room there takes focus.
    await page.evaluate(() => window.scrollTo(0, 1500));
    await frames();
    await viewMap(page).evaluate(el => el.click());
    await expect(viewRooms(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#rooms-list .row:focus')).toHaveCount(1);
    await expect.poll(clear).toBe(true);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1000);
  });
}

test('when another building fails to load, the rooms kept on screen keep their own name', async ({ page, appURL }) => {
  let fail = false;
  await page.route('**/api/schedule-data', route => route.abort());
  await contract(page, {
    rooms: [room('CKB', '101', 45), room('FMH', '103', 90)],
    intercept: async (route, url) => {
      if (!fail || url.pathname !== '/api/rooms') return false;
      await route.abort('failed');
      return true;
    },
  });
  await ready(page, appURL, `${PLAN}&building=CKB`);
  fail = true;
  await page.getByRole('group', { name: 'Building' }).getByRole('button', { name: /^FMH/ }).click();
  await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'error');
  await expect(page.locator('#rooms-count')).toHaveText('1 room free in CKB');
  await expect(page.locator('#rooms-list .title')).toHaveText(['101']);
  fail = false;
  await page.getByRole('button', { name: 'Retry' }).first().click();
  await expect(page.locator('#rooms-count')).toHaveText('1 room free in FMH');
  await expect(page.locator('#rooms-list .title')).toHaveText(['103']);
});

test('at 320px the time left starts at one edge, however long the building code', async ({ page, appURL }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await contract(page, { rooms: [room('CKB', '101', 45), room('ENGINEERING', '102', 200), room('GITC', '103', null)] });
  await ready(page, appURL, PLAN);
  const edges = await page.locator('#rooms-list .left').evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().left)));
  expect(edges).toHaveLength(3);
  expect(new Set(edges).size).toBe(1);
});

test('the text and the length bar of a row never run into each other on a phone', async ({ page, appURL }) => {
  await contract(page, { rooms: [room('CKB', '101', 90), room('ENGINEERING', '236C', null), room('GITC', '1400', 20)] });
  await ready(page, appURL, PLAN);
  for (const width of [320, 332, 340, 360, 375, 430, 520, 667]) {
    await page.setViewportSize({ width, height: 667 });
    const hits = await page.locator('#rooms-list .row').evaluateAll(rows => rows.flatMap(row => {
      const parts = [...row.querySelectorAll('.badge, .title, .left, .status, .runway, .sub')].map(el => {
        const range = document.createRange();
        range.selectNodeContents(el); // the words themselves, which can spill out of their box
        const rects = el.matches('.runway, .badge') ? [el.getBoundingClientRect()] : [...range.getClientRects()];
        return { name: el.classList[0], rects: rects.filter(r => r.width > 0) };
      });
      return parts.flatMap((a, i) => parts.slice(i + 1).filter(b => a.rects.some(p => b.rects.some(q =>
        p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 3 && q.top < p.bottom - 3))).map(b => `${a.name}/${b.name}`));
    }));
    expect(hits, `at ${width}px`).toEqual([]);
  }
});

test.describe('a length refused late in the evening', () => {
  test.use({ fixtureNow: '2026-10-06T03:00:00.000Z' }); // Monday 23:00 Eastern
  const LATE = [room('CKB', '101', 45), room('CKB', '103', null)];
  /** The server holds every request for an hour, then finds the hour no longer fits. */
  const refuseHour = (page, held) => contract(page, {
    rooms: LATE,
    intercept: async (route, url) => {
      if (url.searchParams.get('for') !== '60') return false;
      await held;
      await route.fulfill(ended).catch(() => {}); // a request the page has dropped
      return true;
    },
  });
  const back = page => page.getByRole('alert').filter({ hasText: 'the previous one is back' });
  const gate = () => { let open; const held = new Promise(resolve => { open = resolve; }); return { held, open }; };

  test('undoing it keeps the start time chosen just before it', async ({ page, appURL }) => {
    const { held, open } = gate(), live = gate();
    await contract(page, {
      rooms: LATE,
      intercept: async (route, url) => {
        if (url.pathname === '/api/schedule-info' || url.searchParams.has('at')) return false;
        if (url.searchParams.get('for') === '60') {
          await held;
          await route.fulfill(ended).catch(() => {});
          return true;
        }
        await live.held; // the live answer has not come when the length is chosen
        return false;
      },
    });
    await ready(page, appURL, `${PLAN}&for=30`);
    await page.getByRole('button', { name: 'Filters' }).click();
    await filterSheet(page).getByLabel('Day', { exact: true }).selectOption('');
    await filterSheet(page).getByLabel('From (Eastern)').fill('');
    await filterSheet(page).getByRole('button', { name: 'Apply' }).click();
    await expect(page).not.toHaveURL(/at=13/);
    await spans(page).getByRole('button', { name: '1h+' }).click();
    await expect(page).toHaveURL(/for=60/);
    live.open();
    open();
    await expect(back(page)).toBeVisible();
    await expect(pressed(page)).toHaveText('30m+');
    await expect(page).not.toHaveURL(/day=|at=/);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
  });

  test('it is still undone after the connection drops and comes back', async ({ page, context, appURL }) => {
    const { held, open } = gate();
    await refuseHour(page, held);
    await ready(page, appURL, '?view=rooms&freeAllDay=1');
    await spans(page).getByRole('button', { name: '1h+' }).click();
    await context.setOffline(true);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'offline');
    open();
    await context.setOffline(false);
    await expect(back(page)).toBeVisible();
    await expect(pressed(page)).toHaveText('All day');
    await expect(page).toHaveURL(/freeAllDay=1/);
    await expect(page.locator('#rooms-list .title')).toHaveText(['103']);
  });

  test('a refused length keeps a newer rest-of-day filter choice', async ({ page, appURL }) => {
    const { held, open } = gate();
    await refuseHour(page, held);
    await ready(page, appURL, '?view=rooms&freeAllDay=1');
    await spans(page).getByRole('button', { name: '1h+' }).click();
    await expect(page).toHaveURL(/for=60/);
    await page.getByRole('button', { name: 'Filters' }).click();
    await expect(filterSheet(page).getByLabel('Only rooms free for the rest of the day')).not.toBeChecked();
    await filterSheet(page).getByRole('button', { name: 'Apply' }).click();
    open();
    await expect(back(page)).toBeVisible();
    await expect(pressed(page)).toHaveText('Now');
    await expect(page).not.toHaveURL(/freeAllDay/);
  });

  test('a length that no longer fits either is dropped, not brought back', async ({ page, context, appURL }) => {
    const { held, open } = gate();
    await refuseHour(page, held);
    await ready(page, appURL, '?view=rooms&for=30');
    await spans(page).getByRole('button', { name: '1h+' }).click();
    await context.setOffline(true);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'offline');
    await page.clock.setFixedTime(new Date('2026-10-06T03:40:00.000Z')); // 23:40
    open();
    await context.setOffline(false);
    await expect(page.getByRole('alert').filter({ hasText: 'has run out for today' })).toBeVisible();
    await expect(pressed(page)).toHaveText('Now');
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
  });

  test('Back and Forward end the undo: the page in the history stays as it was', async ({ page, appURL }) => {
    const { held, open } = gate();
    let first = true; // only the page's first answers come before the end
    await contract(page, {
      rooms: LATE,
      intercept: async (route, url) => {
        if (first) return false;
        await held;
        if (url.searchParams.get('for') !== '60') return false;
        await route.fulfill(ended).catch(() => {});
        return true;
      },
    });
    await ready(page, appURL, '?view=rooms&freeAllDay=1');
    first = false;
    await page.evaluate(() => { location.hash = 'content'; }); // what "Skip to content" does
    await spans(page).getByRole('button', { name: '1h+' }).click();
    await expect(page).toHaveURL(/for=60/);
    await page.goBack();
    await expect(page).toHaveURL(/freeAllDay=1/);
    await page.goForward();
    await expect(page).toHaveURL(/for=60/);
    open();
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'window-ended');
    await expect(page).toHaveURL(/for=60/);
    await expect(page).not.toHaveURL(/freeAllDay/);
    await expect(back(page)).toHaveCount(0);
  });

  test('Forward to another page of the same time ends the undo too', async ({ page, appURL }) => {
    const { held, open } = gate();
    await refuseHour(page, held);
    await ready(page, appURL, '?view=rooms&freeAllDay=1');
    await spans(page).getByRole('button', { name: '1h+' }).click();
    await expect(page).toHaveURL(/for=60/);
    await page.evaluate(() => { location.hash = 'content'; });
    await page.getByRole('button', { name: /^Saved/ }).click();
    await expect(page).toHaveURL(/saved=1/);
    await page.goBack();
    await expect(page).not.toHaveURL(/saved=1/);
    await page.goForward();
    await expect(page).toHaveURL(/saved=1/);
    open();
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'window-ended');
    await expect(page).toHaveURL(/for=60/);
    await expect(page).not.toHaveURL(/freeAllDay/);
  });

  test('an old length the server refuses as well is taken off', async ({ page, appURL }) => {
    let over = false; // the minute turns on the server while the hour is checked
    await contract(page, {
      rooms: LATE,
      intercept: async (route, url) => {
        if (url.searchParams.get('for') === '60') over = true;
        if (!over || !url.searchParams.has('for')) return false;
        await route.fulfill(ended).catch(() => {});
        return true;
      },
    });
    await ready(page, appURL, '?view=rooms&for=30');
    await spans(page).getByRole('button', { name: '1h+' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'it was taken off' })).toBeVisible();
    await expect(pressed(page)).toHaveText('Now');
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
    await expect(back(page)).toHaveCount(0);
  });

  test('skipping to the content while it is checked does not lose the undo', async ({ page, appURL }) => {
    const { held, open } = gate();
    await refuseHour(page, held);
    await ready(page, appURL, '?view=rooms&for=30');
    await spans(page).getByRole('button', { name: '1h+' }).click();
    await expect(page).toHaveURL(/for=60/);
    await page.evaluate(() => { location.hash = 'content'; });
    open();
    await expect(back(page)).toBeVisible();
    await expect(pressed(page)).toHaveText('30m+');
  });
});

test('the number of free rooms read out is the one on screen', async ({ page, appURL }) => {
  await contract(page, { rooms: [room('CKB', '101', 45), room('CKB', '103', null), room('FMH', '104', 90)] });
  const spoken = page.locator('#announcer');
  await ready(page, appURL, `${PLAN}&freeAllDay=1`);
  await expect(page.locator('#rooms-count')).toHaveText('1 room free for the rest of the day');
  await expect(spoken).toContainText('1 room free for the rest of the day.');
  await page.locator('.chips .chip').filter({ hasText: 'FMH' }).click();
  await expect(page.locator('#rooms-count')).toHaveText('0 rooms free for the rest of the day in FMH');
  await expect(spoken).toContainText('0 rooms free for the rest of the day in FMH.');
  // The map counts the whole campus, whatever building the list is filtered to.
  await ready(page, appURL, '?day=Monday&at=13:00&freeAllDay=1&building=FMH');
  await expect(page.locator('.totals')).toHaveText('1 of 3 rooms free');
  await expect(spoken).toContainText('1 room free for the rest of the day.');
  await spans(page).getByRole('button', { name: 'At start' }).click();
  await expect(page.locator('.totals')).toHaveText('3 of 3 rooms free');
  await expect(spoken).toHaveText('3 rooms free.');
});

test('a count is read out for the filter, the saved rooms and the map card on screen', async ({ page, appURL }) => {
  await contract(page, {
    rooms: [room('CKB', '101', 45), room('CKB', '103', null), room('FMH', '104', null)],
    coordinates: { CKB: { lat: 40.7421, lng: -74.1784 }, FMH: { lat: 40.7424, lng: -74.1773 } },
  });
  const spoken = page.locator('#announcer'), count = page.locator('#rooms-count');
  await ready(page, appURL, PLAN);
  await expect(spoken).toContainText('3 rooms free.');
  // Only the rest-of-day choice changes: the same answer, filtered here.
  await page.getByRole('button', { name: 'Filters' }).click();
  await filterSheet(page).getByLabel('Only rooms free for the rest of the day').check();
  await filterSheet(page).getByRole('button', { name: 'Apply' }).click();
  await expect(count).toHaveText('2 rooms free for the rest of the day');
  await expect(spoken).toHaveText('2 rooms free for the rest of the day.');
  await page.getByRole('button', { name: 'Save CKB 103' }).click();
  await page.getByRole('button', { name: /^Saved/ }).click();
  await expect(count).toHaveText('1 saved room');
  await expect(spoken).toHaveText('1 saved room.');
  // Saved rooms, from a link.
  await ready(page, appURL, `${PLAN}&saved=1`);
  await expect(count).toHaveText('1 saved room');
  await expect(spoken).toContainText('1 saved room.');
  // The map with a building's card open: that building, not the campus.
  await ready(page, appURL, `${PLAN}&building=CKB`);
  await viewMap(page).click();
  await expect(card(page).locator('.open')).toHaveText('2 open');
  await spans(page).getByRole('button', { name: '30m+' }).click();
  await expect(spoken).toContainText('2 rooms free in CKB.');
});

test('a live refresh announces a changed rest-of-day count', async ({ page, appURL }) => {
  await page.clock.install({ time: new Date('2026-10-05T17:00:00Z') });
  let minutes = 45;
  await contract(page, { rooms: () => [room('CKB', '101', minutes)] });
  await ready(page, appURL, '?view=rooms&freeAllDay=1');
  const count = page.locator('#rooms-count'), spoken = page.locator('#announcer');
  await expect(spoken).toContainText('0 rooms free for the rest of the day.');
  minutes = null;
  await page.clock.fastForward(60001);
  await expect(count).toHaveText('1 room free for the rest of the day');
  await expect(spoken).toContainText('1 room free for the rest of the day.');
});

test('Saved announces its count before loading and stays quiet on an unchanged refresh', async ({ page, appURL }) => {
  await page.clock.install({ time: new Date('2026-10-05T17:00:00Z') });
  let release;
  let held = new Promise(resolve => { release = resolve; });
  await contract(page, { intercept: async () => { await held; return false; } });
  await page.goto(`${appURL}/?view=rooms`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Saved/ }).click();
  const spoken = page.locator('#announcer');
  await expect(page.locator('#rooms-count')).toHaveText('0 saved rooms');
  await expect(spoken).toHaveText('0 saved rooms.');
  release();
  await ready(page, appURL);
  await page.getByRole('button', { name: /^Saved/ }).click();
  await expect(spoken).toHaveText('0 saved rooms.');
  await spoken.evaluate(region => {
    window.savedAnnouncements = [];
    new MutationObserver(() => window.savedAnnouncements.push(region.textContent))
      .observe(region, { childList: true, subtree: true, characterData: true });
  });
  held = new Promise(resolve => { release = resolve; });
  await page.clock.fastForward(60001);
  const status = page.locator('#data-status');
  await expect(status).toHaveAttribute('data-state', 'refreshing');
  release();
  await expect(status).toHaveAttribute('data-state', 'success');
  expect(await page.evaluate(() => window.savedAnnouncements)).toEqual([]);
});

test('Saved keeps its count when a refresh finds no rooms in the schedule', async ({ page, appURL }) => {
  await page.clock.install({ time: new Date('2026-10-05T17:00:00Z') });
  let rooms = [room('CKB', '103', null)];
  await contract(page, { rooms: () => rooms });
  await ready(page, appURL);
  await page.getByRole('button', { name: 'Save CKB 103' }).click();
  await page.getByRole('button', { name: /^Saved/ }).click();
  rooms = [];
  await page.clock.fastForward(60001);
  await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'empty');
  await expect(page.locator('#rooms-count')).toHaveText('1 saved room');
  await expect(page.locator('#announcer')).toContainText('1 saved room.');
});
