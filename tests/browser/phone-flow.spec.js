const { test, expect } = require('./fixtures');
const { contract, list, ready, roomRow, filterSheet, settled } = require('./helpers');

// Phones: from choosing a time to a free room.
const room = (building, name, minutes, extra = {}) => ({
  building, room: name, floor: 1, empty: true, minutes_until_next: minutes, capacity: 30, matches_requested_window: true,
  available_from_min: 780, available_until_min: minutes === null ? null : 780 + minutes, ...extra,
});
const PLAN = '?view=rooms&day=Monday&at=13:00';
const tab = (page, name) => page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true });
const spans = page => page.getByRole('group', { name: 'Free for' });
const titles = page => page.locator('#rooms-list .title').allTextContents();

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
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
    for (const target of [page.getByRole('button', { name: 'Share' }), ...await spans(page).getByRole('button').all()]) await big(target);
    expect(await sideways()).toBe(0);
    await tab(page, 'Buildings').click();
    for (const target of await spans(page).getByRole('button').all()) await big(target);
    expect(await sideways()).toBe(0);
  });
}

test('a link to one building shows its chip,', async ({ page, appURL }) => {
  await contract(page, { rooms: ['CAB', 'CAMP', 'CKB', 'COLT', 'CTR', 'CULM', 'FMH', 'KUPF', 'TIER', 'WEST'].map(b => room(b, '1', 60)) });
  await ready(page, appURL, `${PLAN}&building=WEST`);
  await expect(page.getByRole('group', { name: 'Building' }).getByRole('button', { pressed: true })).toBeInViewport({ ratio: 0.99 });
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
  await ready(page, appURL, `${PLAN}&for=30&building=CKB`);
  await spans(page).getByRole('button', { name: '1h+' }).click();
  await page.locator('.chips .chip').filter({ hasText: 'FMH' }).click();
  await expect(page).toHaveURL(/for=60/);
  release();
  await expect(page.getByRole('alert').filter({ hasText: 'the previous one is back' })).toBeVisible();
  await expect(pressed(page)).toHaveText('30m+');
  await expect(page).toHaveURL(/building=FMH/);
  await expect(page).toHaveURL(/for=30/);
  await expect(page.locator('#rooms-list .title')).toHaveText(['103']);
});

test('only rooms free for the rest of the day means the same in both lists and in the choices', async ({ page, appURL }) => {
  await contract(page, {
    rooms: [room('CKB', '101', 45), room('CKB', '102', 200), room('CKB', '103', null), room('FMH', '104', 90)],
    coordinates: { CKB: { lat: 40.7421, lng: -74.1784 }, FMH: { lat: 40.7424, lng: -74.1773 } },
  });
  await ready(page, appURL, `${PLAN}&freeAllDay=1`);
  await expect(pressed(page)).toHaveText('All day');
  await expect(page.locator('#rooms-list .title')).toHaveText(['103']);
  await expect(page.locator('.chips .chip')).toHaveText(['All', /CKB\s*1/, /FMH\s*0/]);
  await tab(page, 'Buildings').click();
  await expect(pressed(page)).toHaveText('All day');
  await expect(page.locator('[data-focus-key="building:FMH"]')).toHaveCount(0); // full buildings are hidden
  await expect(page.locator('[data-focus-key="building:CKB"]')).toHaveAccessibleName(/1 of 3 rooms free/);
  await page.locator('[data-focus-key="building:CKB"]').click();
  const panel = page.getByRole('dialog', { name: 'Building CKB' });
  await expect(panel.locator('.stats')).toContainText('1 free');
  await expect(panel.locator('.floor-title').first()).toContainText('1 free');
  await panel.getByRole('button', { name: 'Close building' }).click();
  // Another choice replaces it, everywhere.
  await spans(page).getByRole('button', { name: 'At start' }).click();
  await expect(pressed(page)).toHaveText('At start');
  await expect(page.locator('[data-focus-key="building:CKB"]')).toHaveAccessibleName(/3 of 3 rooms free/);
  await expect(page).not.toHaveURL(/freeAllDay/);
  await tab(page, 'Rooms').click();
  await expect(page.locator('#rooms-list .title')).toHaveText(['103', '102', '104', '101']);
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
  // Buildings counts the whole campus, whatever building the list is filtered to.
  await ready(page, appURL, '?day=Monday&at=13:00&freeAllDay=1&building=FMH');
  await expect(page.locator('.totals')).toHaveText('1 of 3 rooms free');
  await expect(spoken).toContainText('1 room free for the rest of the day.');
  await spans(page).getByRole('button', { name: 'At start' }).click();
  await expect(page.locator('.totals')).toHaveText('3 of 3 rooms free');
  await expect(spoken).toHaveText('3 rooms free.');
});

test('a count is read out for the filter, the saved rooms and the building list on screen', async ({ page, appURL }) => {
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

test('quick filters set the window, the counts follow it, and a duration past midnight is refused', async ({ page, appURL }) => {
  await page.goto(appURL);
  await page.getByLabel('Hide full').uncheck(); // CKB stays listed with no room free
  const ckb = page.locator('[data-focus-key="building:CKB"]');
  const spans = page.getByRole('group', { name: 'Free for' });
  await expect(spans.getByRole('button', { name: 'Now' })).toHaveAttribute('aria-pressed', 'true');
  await expect(ckb).toHaveAccessibleName(/2 of 2 rooms free/);
  await spans.getByRole('button', { name: '1h+' }).click();
  await expect(page).toHaveURL(/for=60/);
  await expect(page.locator('#data-status .moment')).toContainText('for 1 h or more');
  await expect(ckb).toHaveAccessibleName(/2 of 2 rooms free/);
  await spans.getByRole('button', { name: 'All day' }).click();
  await expect(page).toHaveURL(/until=23(%3A|:)59/);
  await expect(page.locator('#data-status .moment')).toContainText('until 11:59 PM');
  await expect(ckb).toHaveAccessibleName(/0 of 2 rooms free/); // both CKB rooms have a later class
  await spans.getByRole('button', { name: 'Now' }).click();
  await expect(page).not.toHaveURL(/for=|until=/);
  await expect(ckb).toHaveAccessibleName(/2 of 2 rooms free/);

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

test('tapping the same quick filter twice sends one request, and a rejection puts the last filter back', async ({ page, appURL }) => {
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

test('a quick-filter error clears when the filters change another way', async ({ page, appURL }) => {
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

test.describe('quick filters near midnight', () => {
  test.use({ fixtureNow: '2026-10-06T03:59:20.000Z' }); // Monday 23:59 Eastern

  test('All day at 11:59 PM is refused before anything is sent', async ({ page, appURL }) => {
    await page.goto(appURL);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
    await page.getByRole('group', { name: 'Free for' }).getByRole('button', { name: 'All day' }).click();
    await expect(page.getByRole('alert')).toContainText('nothing left of the day');
    await expect(page).not.toHaveURL(/until=/);
    await expect(page.locator('#data-status')).toHaveAttribute('data-state', 'success');
  });
});
