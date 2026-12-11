const { test, expect, FIXED_NOW } = require('./fixtures');
const { FETCHED, rooms, detail, contract, headersFor, status, list, roomRow, roomSheet, buildingPanel, filterSheet, finder, ready, tapRoom, settled } = require('./helpers');

const statusText = page => page.locator('#data-status-text');
const whenBar = page => page.locator('#data-status .moment');
// A real browser refresh trigger: reconnecting refreshes the whole screen.
const reconnect = page => page.evaluate(() => window.dispatchEvent(new Event('online')));
const countOf = (calls, path) => calls.filter(u => u.pathname === path).length;

test('Saved ignores hidden building and duration, retains occupied and missing pins', async ({ page, appURL }) => {
  await contract(page);
  await page.addInitScript(() => localStorage.setItem('pinnedRooms', JSON.stringify(['CKB|G-08', 'OLD|100A'])));
  await ready(page, appURL, '?view=rooms&saved=1&building=FMH&for=120');
  await expect(list(page)).toContainText('G-08');
  await expect(list(page)).toContainText('In use until 3:00');
  await expect(list(page)).toContainText('Not free for your whole window');
  await expect(list(page)).toContainText('100A');
  await expect(list(page)).toContainText('Not in this schedule');
});

test('gap commits one query through reopen, sort, share and detail; invalid end is inline', async ({ page, appURL }) => {
  const calls = await contract(page);
  await ready(page, appURL, '?day=Monday&for=30');
  await page.getByRole('button', { name: /Find a free room/ }).click();
  const sheet = finder(page);
  await sheet.getByLabel('Free from (Eastern)').fill('13:00');
  await sheet.getByLabel('Free until (Eastern)').fill('15:00');
  await sheet.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(page).toHaveURL(/until=15%3A00/);
  await expect(sheet.locator('#gap-summary')).toContainText('3:00 PM');
  await sheet.getByRole('button', { name: 'Close finder' }).click();
  await page.getByRole('button', { name: /Find a free room/ }).click();
  await sheet.getByRole('button', { name: 'Most free time' }).click();
  await expect(sheet.getByLabel('Free from (Eastern)')).toHaveValue('13:00');
  await expect(sheet.getByLabel('Free until (Eastern)')).toHaveValue('15:00');
  await roomRow(sheet, 'CKB', '217').click();
  await expect(roomSheet(page)).toBeVisible();
  await expect.poll(() => calls.filter(u => u.pathname === '/api/room/schedule').at(-1)?.searchParams.get('until')).toBe('15:00');
  await page.keyboard.press('Escape');
  for (const until of ['13:00', '12:00']) {
    await sheet.getByLabel('Free until (Eastern)').fill(until);
    await sheet.getByRole('button', { name: 'Find', exact: true }).click();
    await expect(sheet.getByRole('alert')).toContainText('after');
    await expect(page).toHaveURL(/until=15%3A00/);
  }
});

test('a late answer for an older query never replaces the newer one', async ({ page, appURL }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let oldStarted = false;
  await contract(page, {
    rooms: url => (url.searchParams.get('at') === '09:00' ? [{ ...rooms[0], room: 'OLD' }] : rooms),
    intercept: async (route, url) => {
      if (url.searchParams.get('at') !== '09:00') return false;
      oldStarted = true;
      await held;
      return false; // Old responses are valid, coherent data, not errors.
    },
  });
  await ready(page, appURL);
  await page.getByRole('button', { name: 'Filters' }).click();
  await filterSheet(page).getByLabel('From (Eastern)').fill('09:00');
  await filterSheet(page).getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => oldStarted).toBe(true);
  await page.getByRole('button', { name: 'Filters' }).click();
  await filterSheet(page).getByLabel('From (Eastern)').fill('13:00');
  await filterSheet(page).getByRole('button', { name: 'Apply' }).click();
  await expect(whenBar(page)).toContainText('1:00 PM');
  await expect(list(page)).toContainText('217');
  release();
  await page.waitForTimeout(200);
  await expect(list(page)).toContainText('217');
  await expect(list(page)).not.toContainText('OLD');
  await expect(whenBar(page)).toContainText('1:00 PM');
});

test('refresh updates the list, building tiles, open room and search without dropping focus', async ({ page, appURL }) => {
  let occupied = false;
  const calls = await contract(page, { rooms: () => rooms.map(r => r.room === '217'
    ? { ...r, empty: !occupied, matches_requested_window: !occupied, minutes_until_next: occupied ? null : 90, available_from_min: occupied ? 900 : 780 } : r) });
  await page.addInitScript(() => localStorage.setItem('pinnedRooms', '["CKB|217"]'));
  await ready(page, appURL, '?view=rooms&saved=1');
  const row = roomRow(page, 'CKB', '217');
  await row.focus();
  await reconnect(page);
  await expect.poll(() => countOf(calls, '/api/rooms/all')).toBe(2);
  await expect(row).toBeFocused();
  await page.getByRole('button', { name: 'Campus', exact: true }).first().click();
  await page.getByRole('button', { name: /^CKB Hall/ }).click();
  await buildingPanel(page).getByRole('button', { name: /^Room 217/ }).click();
  await expect(roomSheet(page).locator('#room-status')).toContainText('Free until 2:30');
  occupied = true;
  const before = countOf(calls, '/api/rooms/all');
  await reconnect(page);
  await expect.poll(() => countOf(calls, '/api/rooms/all')).toBeGreaterThan(before);
  await expect(roomSheet(page).locator('#room-status')).toContainText('In use until 3:00');
  await page.keyboard.press('Escape');
  await expect(buildingPanel(page).getByRole('button', { name: /^Room 217/ })).toContainText('In use');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Rooms', exact: true }).first().click();
  await expect(list(page)).toContainText('In use until 3:00');
  await page.getByRole('combobox', { name: 'Search rooms and buildings' }).first().fill('217');
  await expect(page.getByRole('listbox', { name: 'Search suggestions' })).toContainText('In use until 3:00');
  // An open Finder follows the refresh too.
  await page.keyboard.press('Escape');
  occupied = false;
  await reconnect(page);
  await expect(list(page)).toContainText('Free until 2:30');
  await page.getByRole('button', { name: 'Campus', exact: true }).first().click();
  await page.getByRole('button', { name: /^Find a free room/ }).click();
  await expect(finder(page)).toContainText('217');
  occupied = true;
  const finderBefore = countOf(calls, '/api/rooms/all');
  await reconnect(page);
  await expect.poll(() => countOf(calls, '/api/rooms/all')).toBeGreaterThan(finderBefore);
  await expect(finder(page)).toBeVisible();
  await expect(finder(page)).not.toContainText('217');
});

test('tapping a room asks for the current availability with that room and opens scrolled to the selected time', async ({ page, appURL }) => {
  const classes = Array.from({ length: 10 }, (_, i) => ({ start_min: 420 + i * 80, end_min: 495 + i * 80, is_current: false, course: `C${i}` }));
  classes[4].is_current = true; // 12:00–13:15; the query time is 13:00
  const calls = await contract(page, { intercept: async (route, url) => {
    if (url.pathname !== '/api/room/schedule') return false;
    await route.fulfill({ json: { ...detail(rooms[0], url.searchParams), classes }, headers: headersFor(url) });
    return true;
  } });
  await page.setViewportSize({ width: 390, height: 664 });
  await ready(page, appURL);
  const before = calls.length;
  await tapRoom(page, 'CKB', '217');
  await expect(page.locator('#room-classes')).toContainText('C4');
  expect(calls.slice(before).map(u => u.pathname)).toEqual(['/api/room/schedule']);
  expect(calls[before].searchParams.get('at')).toBe('13:00');
  const marker = page.locator('#room-classes [data-now-marker]');
  await expect(marker).toHaveText('Now · 1:00 PM');
  expect(await marker.evaluate(el => el.nextElementSibling.textContent)).toContain('C4');
  await expect(page.locator('#room-classes [data-past]')).toHaveCount(4);
  await expect(page.locator('#room-classes')).not.toHaveJSProperty('scrollTop', 0);
  await settled(roomSheet(page));
  const [scroller, current] = await Promise.all([page.locator('#room-classes').boundingBox(),
    page.locator('#room-classes li', { hasText: 'C4' }).boundingBox()]);
  expect(current.y).toBeGreaterThanOrEqual(scroller.y);
  expect(current.y + current.height).toBeLessThanOrEqual(scroller.y + scroller.height);
  // A periodic refresh re-renders the room without moving the reader.
  await page.locator('#room-classes').evaluate(el => { el.scrollTop = 0; });
  await reconnect(page);
  await expect.poll(() => countOf(calls, '/api/rooms/all')).toBe(2);
  await expect(page.locator('#room-classes')).toHaveJSProperty('scrollTop', 0);
});

for (const [name, change] of [['schedule version', { 'X-Schedule-Version': 'v2' }], ['minute', { 'X-Query-Time': '13:01' }]]) {
  test(`a room answer for a different ${name} is never committed: the batch is asked again`, async ({ page, appURL }) => {
    let shift = false;
    const calls = await contract(page, { intercept: async (route, url) => {
      if (url.pathname !== '/api/room/schedule' || !shift) return false;
      await route.fulfill({ json: detail(rooms[0], url.searchParams), headers: { ...headersFor(url), ...change } });
      return true;
    } });
    await ready(page, appURL);
    shift = true;
    const before = calls.length;
    await tapRoom(page, 'CKB', '217');
    await expect.poll(() => countOf(calls.slice(before), '/api/rooms/all')).toBe(2); // the open and its one retry
    await expect(status(page)).toHaveAttribute('data-state', 'inconsistent');
    await expect(roomSheet(page).locator('#room-status')).not.toContainText('Free until');
  });
}

test('the time marker says Last known for an offline replay', async ({ page, appURL }) => {
  await contract(page, { offline: true });
  await page.goto(appURL + '?view=rooms&room=CKB-G-08');
  await expect(page.locator('#room-classes [data-now-marker]')).toHaveText('Last known · 1:00 PM');
});

test('success then HTTP failure keeps the results and their time, with a visible Retry', async ({ page, appURL }) => {
  let fail = false;
  await contract(page, { intercept: async (route, url) => {
    if (fail && url.pathname === '/api/rooms/all') { await route.fulfill({ status: 500, json: { error: 'outage' } }); return true; }
    return false;
  } });
  await ready(page, appURL);
  fail = true;
  await reconnect(page);
  await expect(status(page)).toHaveAttribute('data-state', 'error');
  await expect(list(page)).toContainText('217');
  await expect(statusText(page)).toContainText(/failed/i);
  await expect(statusText(page)).toContainText('Showing rooms as of 1:00 PM');
  await expect(whenBar(page)).toContainText('Last known');
  fail = false;
  await status(page).getByRole('button', { name: 'Retry' }).click();
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  await expect(whenBar(page)).toContainText('Now');
});

test('mixed schedule versions publish no part of a refresh', async ({ page, appURL }) => {
  let mixed = false;
  await contract(page, { intercept: async (route, url) => {
    if (!mixed || url.pathname !== '/api/rooms/all') return false;
    await route.fulfill({ json: [], headers: { ...headersFor(url), 'X-Schedule-Version': 'v2' } });
    return true;
  } });
  await ready(page, appURL);
  mixed = true;
  await reconnect(page);
  await expect(status(page)).toHaveAttribute('data-state', 'inconsistent');
  await expect(statusText(page)).toContainText(/changed/i);
  await expect(list(page)).toContainText('217');
});

test('an offline replay keeps its original time and query, and never says Now', async ({ page, appURL }) => {
  await contract(page, { offline: true, fetchedAt: '2026-10-05T16:00:00Z' });
  await ready(page, appURL, '?view=rooms&day=Monday&at=12:00', 'offline');
  await expect(whenBar(page)).toContainText('Planning for Monday 12:00 PM');
  await expect(statusText(page)).toContainText("You're offline. Showing what we had at 12:00 PM.");
  await reconnect(page);
  await expect(statusText(page)).toContainText('12:00 PM');
});

test('a replayed live answer reads Last known on every surface', async ({ page, appURL }) => {
  await contract(page, { offline: true, fetchedAt: '2026-10-05T16:00:00Z' });
  await ready(page, appURL, '?view=rooms', 'offline');
  await expect(whenBar(page)).toContainText('Last known Monday 1:00 PM');
  await expect(page.locator('#data-status')).not.toContainText(/\bNow\b/);
  await tapRoom(page, 'CKB', '217');
  await expect(roomSheet(page)).toContainText("You're offline");
  await expect(roomSheet(page)).not.toContainText(/\bNow\b/);
});

test('a valid empty roster is success, not a retry loop or stale fallback', async ({ page, appURL }) => {
  const calls = await contract(page, { rooms: [] });
  await ready(page, appURL, '?view=rooms', 'empty');
  const count = countOf(calls, '/api/rooms/all');
  await page.getByRole('combobox', { name: 'Search rooms and buildings' }).first().fill('217');
  await expect(page.getByRole('listbox', { name: 'Search suggestions' })).toContainText('No matches');
  expect(countOf(calls, '/api/rooms/all')).toBe(count);
  await expect(statusText(page)).toContainText('no rooms in this schedule');
});

test('a first-load timeout is bounded and Retry recovers', async ({ page, appURL }) => {
  let hang = true;
  await contract(page, { intercept: async (route, url) => hang && url.pathname === '/api/rooms/all' });
  await page.goto(appURL + '?view=rooms');
  await expect(status(page)).toHaveAttribute('data-state', 'timeout', { timeout: 16000 });
  await expect(list(page)).not.toContainText('217');
  hang = false;
  await status(page).getByRole('button', { name: 'Retry' }).click();
  await expect(list(page)).toContainText('217');
});

test('coming back to the tab and reconnecting both refresh', async ({ page, appURL }) => {
  const calls = await contract(page);
  await ready(page, appURL);
  for (const event of ['online', 'visibilitychange']) {
    const count = countOf(calls, '/api/rooms/all');
    await page.evaluate(event => (event === 'online' ? window : document).dispatchEvent(new Event(event)), event);
    await expect.poll(() => countOf(calls, '/api/rooms/all')).toBeGreaterThan(count);
  }
});

test('an occupied room says when it frees up, and the room sheet uses the chosen threshold', async ({ page, appURL }) => {
  await contract(page);
  await ready(page, appURL, '?view=rooms&day=Monday&at=13:00&soon=120&room=CKB-G-08');
  const sheet = roomSheet(page);
  await expect(sheet.locator('#room-status')).toContainText('In use until 3:00');
  await expect(sheet.locator('#room-status')).toContainText('Free from 3:00 PM for the rest of the day');
  await expect(whenBar(page)).toContainText('Planning for Monday');
  await page.keyboard.press('Escape');
  await tapRoom(page, 'CKB', '217');
  await expect(sheet.locator('#room-status .status.soon')).toHaveText('Free until 2:30');
});

test('zero occupancy does not imply a day without classes', async ({ page, appURL }) => {
  await contract(page, { rooms: rooms.map(r => ({ ...r, empty: true })) });
  await ready(page, appURL);
  await expect(page.getByText('No classes are scheduled')).toHaveCount(0);
});

test('imported identifiers and text stay literal in every renderer', async ({ page, appURL }) => {
  const building = `Q"'><b data-probe>李</b>`;
  const room = `G-08"'><img data-probe src=x>é`;
  await contract(page, { rooms: [{ ...rooms[0], building, room, empty: false, available_from_min: 900 }, ...rooms] });
  await page.addInitScript(pin => localStorage.setItem('pinnedRooms', JSON.stringify([pin])), `${building}|${room}`);
  await ready(page, appURL, '?view=rooms&saved=1');
  await expect(list(page)).toContainText(room);
  await page.getByRole('combobox', { name: 'Search rooms and buildings' }).first().fill('G-08');
  await expect(page.getByRole('listbox', { name: 'Search suggestions' })).toContainText(room);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Free', exact: true }).click();
  await page.getByRole('button', { name: 'Campus', exact: true }).first().click();
  await page.getByLabel('Hide full').uncheck();
  await expect(page.locator('#buildings-list')).toContainText(building);
  await page.getByRole('button', { name: 'Rooms', exact: true }).first().click();
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  await list(page).getByRole('button', { name: /Open schedule/ }).first().click();
  await expect(roomSheet(page).locator('#room-title')).toHaveText(room);
  await expect(roomSheet(page)).toContainText('Systems <intro>');
  await expect(roomSheet(page)).toContainText("O'Neil — 李");
  await expect(page.locator('[data-probe]')).toHaveCount(0);
  await roomSheet(page).getByRole('button', { name: 'Unsave room' }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pinnedRooms')))).toEqual([]);
});

test('Settings export uses a transient Bearer header, never a password URL', async ({ page, appURL, server }) => {
  await contract(page);
  await page.goto(appURL + '?view=settings');
  await expect(page.getByLabel('Semester')).toBeEnabled();
  await page.getByLabel('Upload password').fill(server.uploadPassword);
  const request = page.waitForRequest(r => new URL(r.url()).pathname === '/api/export-schedule');
  await page.getByRole('button', { name: 'Export schedule' }).click();
  const outgoing = await request;
  expect(outgoing.url()).not.toContain(server.uploadPassword);
  expect(outgoing.url()).not.toContain('password');
  expect(outgoing.headers().authorization).toBe(`Bearer ${server.uploadPassword}`);
  await expect(page.getByLabel('Upload password')).toHaveValue('');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(server.uploadPassword);
});

test('a refused upload keeps the file and explains the password', async ({ page, appURL }) => {
  await contract(page, { intercept: async (route, url) => {
    if (url.pathname !== '/api/upload-schedule') return false;
    await route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
    return true;
  } });
  await page.goto(appURL + '?view=settings');
  await expect(page.getByLabel('Semester')).toBeEnabled();
  await page.locator('#schedule-file').setInputFiles({ name: 'retry.csv', mimeType: 'text/csv', buffer: Buffer.from('schedule') });
  await page.getByLabel('Upload password').fill('wrong');
  await page.getByRole('button', { name: 'Upload schedule' }).click();
  await expect(page.locator('#upload-status')).toContainText(/password.*retry/i);
  await expect(page.locator('#chosen-file')).toHaveText('retry.csv');
  await expect(page.getByRole('button', { name: 'Upload schedule' })).toBeEnabled();
  await expect(page.getByLabel('Upload password')).toHaveValue('');
});

test('the periodic refresh publishes the new receipt time', async ({ page, appURL }) => {
  await page.clock.install({ time: new Date(FETCHED) });
  let receipt = FETCHED;
  const calls = await contract(page, { fetchedAt: () => receipt });
  await ready(page, appURL);
  await expect(statusText(page)).toContainText('Updated 1:00 PM');
  const count = countOf(calls, '/api/rooms/all');
  receipt = '2026-10-05T17:01:00.000Z';
  await page.clock.fastForward(60001);
  await expect.poll(() => countOf(calls, '/api/rooms/all')).toBeGreaterThan(count);
  await expect(statusText(page)).toContainText('Updated 1:01 PM');
});

test('search keyboard selection stays on its room when a refresh reorders results', async ({ page, appURL }) => {
  let reverse = false;
  await contract(page, { rooms: () => (reverse ? [...rooms].reverse() : rooms) });
  await ready(page, appURL);
  const box = page.getByRole('combobox', { name: 'Search rooms and buildings' }).first();
  await box.fill('CKB');
  for (let i = 0; i < 3; i++) await box.press('ArrowDown');
  const selected = () => page.locator('[role="option"][aria-selected="true"]').textContent();
  const before = await selected();
  expect(before).toMatch(/CKB (217|G-08)/);
  reverse = true;
  await reconnect(page);
  await page.waitForTimeout(300);
  expect(await selected()).toBe(before);
  await expect(box).toHaveAttribute('aria-activedescendant', /opt-\d+/);
});

test('a room that fails to load leaves the loading state with a Retry', async ({ page, appURL }) => {
  await contract(page, { intercept: async (route, url) => {
    if (url.pathname !== '/api/room/schedule') return false;
    await route.fulfill({ status: 500, json: { error: 'outage' } });
    return true;
  } });
  await ready(page, appURL);
  await tapRoom(page, 'CKB', '217');
  await expect(roomSheet(page).locator('#room-status')).toContainText('Schedule unavailable');
  await expect(roomSheet(page).getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('an ended live window is terminal without a retry loop, and clearing it recovers', async ({ page, appURL }) => {
  await page.clock.install({ time: new Date(FETCHED) });
  let ended = false;
  const calls = await contract(page, { intercept: async (route, url) => {
    if (!ended || url.pathname !== '/api/rooms' || !url.searchParams.has('until')) return false;
    await route.fulfill({ status: 400, json: { error_code: 'window_ended' } });
    return true;
  } });
  await ready(page, appURL, '?view=rooms&until=14:00');
  ended = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(status(page)).toHaveAttribute('data-state', 'window-ended');
  await expect(statusText(page)).toContainText('ended');
  await expect(status(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
  const count = calls.length;
  await page.clock.fastForward(120001);
  await page.waitForTimeout(100);
  expect(calls.length).toBe(count);
  await page.getByRole('button', { name: 'Campus', exact: true }).first().click();
  await page.getByRole('button', { name: /Find a free room/ }).click();
  await finder(page).getByRole('button', { name: 'Clear' }).click();
  await expect(status(page)).toHaveAttribute('data-state', 'success');
});

test('a legacy offline payload without context is not shown as availability', async ({ page, appURL }) => {
  await contract(page, { intercept: async (route, url) => {
    if (!['/api/rooms', '/api/rooms/all', '/api/buildings'].includes(url.pathname)) return false;
    await route.fulfill({ json: [], headers: { 'X-Room-Finder-Cache': 'offline' } });
    return true;
  } });
  await ready(page, appURL, '?view=rooms', 'offline');
  await expect(statusText(page)).toContainText('older format');
  await expect(list(page)).toContainText('Rooms will appear once the schedule loads');
});

test('an invalid time in the URL is a visible validation error, never a planned time', async ({ page, appURL }) => {
  await contract(page);
  await ready(page, appURL, '?view=rooms&at=banana', 'invalid');
  await expect(statusText(page)).toContainText('valid time');
  await expect(whenBar(page)).not.toContainText('Planning');
});

test('missing server auth configuration explains recovery and keeps the file', async ({ page, appURL }) => {
  await contract(page, { intercept: async (route, url) => {
    if (url.pathname !== '/api/upload-schedule' && url.pathname !== '/api/export-schedule') return false;
    await route.fulfill({ status: 503, json: { error: 'disabled' } });
    return true;
  } });
  await page.goto(appURL + '?view=settings');
  await expect(page.getByLabel('Semester')).toBeEnabled();
  await page.locator('#schedule-file').setInputFiles({ name: 'retry.csv', mimeType: 'text/csv', buffer: Buffer.from('schedule') });
  await page.getByLabel('Upload password').fill('fixture-password');
  await page.getByRole('button', { name: 'Upload schedule' }).click();
  await expect(page.locator('#upload-status')).toContainText('configured upload password');
  await expect(page.locator('#chosen-file')).toHaveText('retry.csv');
  await page.getByLabel('Upload password').fill('fixture-password');
  await page.getByRole('button', { name: 'Export schedule' }).click();
  await expect(page.locator('#upload-status')).toContainText('administrator');
  await expect(page.getByRole('button', { name: 'Export schedule' })).toBeEnabled();
});

// Real Flask routes, synthetic schedule, no contract fulfilment.
for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 375, height: 812 }]) {
  test(`real endpoints keep query, Saved, finder and room at ${viewport.width}x${viewport.height}`, async ({ page, appURL }, testInfo) => {
    await page.setViewportSize(viewport);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('pinnedRooms', '["FMH|101","OLD|100A"]'));
    await ready(page, appURL, '?view=rooms&day=Monday&at=13:00&until=15:00');
    await expect(whenBar(page)).toContainText('Planning for Monday 1:00 PM');
    await expect(whenBar(page)).toContainText('until 3:00 PM');
    await expect(list(page)).toContainText('G-08');
    await expect(list(page)).not.toContainText('217');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`rooms-${viewport.width}.png`) });
    await page.getByRole('button', { name: 'Saved', exact: true }).click();
    await expect(list(page)).toContainText('In use until 2:00');
    await expect(list(page)).toContainText('Not in this schedule');
    await page.getByRole('button', { name: 'Campus', exact: true }).first().click();
    await page.getByRole('button', { name: /Find a free room/ }).click();
    await expect(finder(page).getByLabel('Free until (Eastern)')).toHaveValue('15:00');
    await expect(finder(page)).toContainText('G-08');
    await expect(finder(page).locator('#finder-results')).not.toContainText('217');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`finder-${viewport.width}.png`) });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Rooms', exact: true }).first().click();
    await list(page).getByRole('button', { name: /^FMH 101/ }).click();
    await expect(roomSheet(page).locator('#room-status')).toContainText('In use until 2:00');
    await expect(roomSheet(page).locator('#room-status')).toContainText('Free from 2:00 PM');
    await page.reload();
    await expect(roomSheet(page).locator('#room-status')).toContainText('In use until 2:00');
    await expect(whenBar(page)).toContainText('until 3:00 PM');
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`detail-${viewport.width}.png`) });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Campus', exact: true }).first().click();
    await page.getByRole('button', { name: /^Central King Building/ }).click();
    await expect(buildingPanel(page)).toContainText('217');
    await expect(status(page)).toHaveAttribute('data-state', 'success');
    expect(errors).toEqual([]);
  });
}

test.describe('late-night real endpoint validation', () => {
  test.use({ fixtureNow: '2026-10-06T02:01:00.000Z' }); // Monday 22:01 Eastern
  for (const query of ['for=120', 'day=Monday&for=120', 'at=22:01&for=120']) {
    test(`an impossible window is terminal and editable: ${query}`, async ({ page, appURL, request }) => {
      const response = await request.get('/api/rooms?' + query);
      expect(response.status()).toBe(400);
      expect((await response.json()).error_code).toBe(query.includes('at=') ? 'invalid_window' : 'duration_exceeds_day');
      await page.clock.install({ time: new Date('2026-10-06T02:01:00.000Z') });
      let requests = 0;
      page.on('request', r => { if (new URL(r.url()).pathname === '/api/rooms') requests++; });
      await ready(page, appURL, '?view=rooms&' + query, 'invalid');
      await expect(statusText(page)).toContainText(/shorter duration|start time/i);
      await expect(status(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
      await status(page).getByRole('button', { name: 'Edit filters' }).click();
      await expect(filterSheet(page).getByLabel('Free for at least')).toBeFocused();
      const count = requests;
      await page.clock.fastForward(120001);
      await page.waitForTimeout(100);
      expect(requests).toBe(count);
      await filterSheet(page).getByLabel('Free for at least').selectOption('30');
      await filterSheet(page).getByRole('button', { name: 'Apply' }).click();
      await expect(status(page)).toHaveAttribute('data-state', 'success');
    });
  }
});

const VALID_CSV = 'Term,Course,Days,Times,Location,Max,Delivery Mode\n202690,CS 113,MW,1:00 PM - 2:20 PM,KUPF 207,40,Face-to-Face\n';

function contrastOf(locator) {
  return locator.evaluate(el => {
    const rgba = value => { const p = value.match(/[\d.]+/g).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
    const layers = [];
    for (let node = el; node; node = node.parentElement) layers.unshift(rgba(getComputedStyle(node).backgroundColor));
    const over = (front, back) => front.slice(0, 3).map((v, i) => v * front[3] + back[i] * (1 - front[3]));
    const background = layers.reduce((back, front) => over(front, back), [255, 255, 255]);
    const ink = over(rgba(getComputedStyle(el).color), background);
    const lum = rgb => rgb.map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const a = lum(ink), b = lum(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

for (const format of ['csv', 'xlsx']) {
  test(`real ${format} upload then export downloads the exact bytes and server filename`, async ({ page, appURL, server }, testInfo) => {
    const bytes = format === 'csv' ? Buffer.from(VALID_CSV) : require('node:child_process').execFileSync(process.env.ROOM_FINDER_TEST_PYTHON, ['-c',
      'import csv,io,sys; from openpyxl import Workbook; w=Workbook(); s=w.active; [s.append(r) for r in csv.reader(io.StringIO(sys.argv[1]))]; b=io.BytesIO(); w.save(b); sys.stdout.buffer.write(b.getvalue())', VALID_CSV]);
    await page.goto(appURL + '?view=settings');
    await page.locator('#schedule-file').setInputFiles({ name: `original.${format}`, mimeType: format === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: bytes });
    await page.getByLabel('Upload password').fill(server.uploadPassword);
    await page.getByRole('button', { name: 'Upload schedule' }).click();
    await expect(page.locator('#upload-status')).toContainText('Schedule loaded');
    await expect(page.locator('#schedule-facts')).toContainText('original');
    await page.getByLabel('Upload password').fill(server.uploadPassword);
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export schedule' }).click();
    const download = await downloaded;
    expect(download.suggestedFilename()).toBe(`Course_Schedule_202690.${format}`);
    expect(await require('node:fs/promises').readFile(await download.path())).toEqual(bytes);
    await expect(page.locator('#upload-status')).toContainText('Schedule exported');
    await expect(page.getByLabel('Upload password')).toHaveValue('');
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      const contrast = await contrastOf(page.getByLabel('Semester'));
      expect(contrast).toBeGreaterThanOrEqual(4.5);
    }
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`export-${format}-success.png`) });
  });
}

test('the selected historical term controls the real export bytes', async ({ page, appURL, request, server }) => {
  const historical = VALID_CSV.replaceAll('202690', '202650');
  for (const body of [VALID_CSV, historical]) {
    const response = await request.post('/api/upload-schedule', { multipart: { password: server.uploadPassword, file: { name: 'term.csv', mimeType: 'text/csv', buffer: Buffer.from(body) } } });
    expect(response.status()).toBe(200);
  }
  await page.goto(appURL + '?view=settings');
  await page.getByLabel('Semester').selectOption('202650');
  await page.getByLabel('Upload password').fill(server.uploadPassword);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export schedule' }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe('Course_Schedule_202650.csv');
  expect(await require('node:fs/promises').readFile(await file.path(), 'utf8')).toBe(historical);
});

test('a capped import diagnostic is literal text, never markup', async ({ page, appURL }) => {
  const diagnostic = '<img src=x onerror="window.injected=true">' + 'x'.repeat(800);
  await contract(page, { intercept: async (route, url) => {
    if (url.pathname !== '/api/upload-schedule') return false;
    await route.fulfill({ status: 422, json: { error: diagnostic } });
    return true;
  } });
  await page.goto(appURL + '?view=settings');
  await page.locator('#schedule-file').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('bad') });
  await page.getByLabel('Upload password').fill('fixture-password');
  await page.getByRole('button', { name: 'Upload schedule' }).click();
  await expect(page.locator('#upload-status')).toHaveText(diagnostic.slice(0, 600));
  await expect(page.locator('#upload-status img')).toHaveCount(0);
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
});

test('export allows a longer read but stays bounded', async ({ page, appURL }) => {
  await page.clock.install({ time: new Date(FETCHED) });
  let exports = 0;
  await contract(page, { intercept: async (route, url) => { if (url.pathname === '/api/export-schedule') { exports++; return true; } return false; } });
  await page.goto(appURL + '?view=settings');
  await expect(page.getByLabel('Semester')).toBeEnabled();
  await page.getByLabel('Upload password').fill('fixture-password');
  await page.getByRole('button', { name: 'Export schedule' }).click();
  await expect.poll(() => exports).toBe(1);
  await page.clock.fastForward(13000);
  await expect(page.getByRole('button', { name: 'Export schedule' })).toBeDisabled();
  await page.clock.fastForward(60000);
  await expect(page.locator('#upload-status')).toContainText('too long');
  await expect(page.getByRole('button', { name: 'Export schedule' })).toBeEnabled();
  await page.waitForTimeout(150);
  expect(exports).toBe(1);
});

for (const failure of ['connectionreset', 502, 504]) {
  test(`an interrupted upload warns it may have applied and never resends: ${failure}`, async ({ page, appURL }) => {
    let calls = 0;
    await contract(page, { intercept: async (route, url) => {
      if (url.pathname !== '/api/upload-schedule') return false;
      calls++;
      if (typeof failure === 'number') await route.fulfill({ status: failure, json: { error: 'upstream unavailable' } });
      else await route.abort(failure);
      return true;
    } });
    await page.goto(appURL + '?view=settings');
    await page.locator('#schedule-file').setInputFiles({ name: 'maybe.csv', mimeType: 'text/csv', buffer: Buffer.from(VALID_CSV) });
    await page.getByLabel('Upload password').fill('fixture-password');
    await page.getByRole('button', { name: 'Upload schedule' }).click();
    await expect(page.locator('#upload-status')).toContainText('may have been applied');
    await page.waitForTimeout(150);
    expect(calls).toBe(1);
  });
}

test('a failed availability refresh keeps the data, labelled Last known', async ({ page, appURL }) => {
  let fail = false;
  await contract(page, { intercept: async (route, url) => {
    if (!fail || url.pathname !== '/api/rooms/all') return false;
    await route.fulfill({ status: 404, json: { error: 'route unavailable' } });
    return true;
  } });
  await ready(page, appURL);
  fail = true;
  await reconnect(page);
  await expect(status(page)).toHaveAttribute('data-state', 'validation');
  await expect(list(page)).toContainText('217');
  await expect(statusText(page)).toContainText('Showing rooms as of 1:00 PM');
  await expect(whenBar(page)).toContainText('Last known');
  await expect(whenBar(page)).not.toContainText(/\bNow\b/);
});

test('with no saved term, export says so without sending a request', async ({ page, appURL }) => {
  let exports = 0;
  page.on('request', r => { if (r.url().includes('/api/export-schedule')) exports++; });
  await page.goto(appURL + '?view=settings');
  await expect(page.locator('#export-note')).toContainText('No saved schedule');
  await page.getByLabel('Upload password').fill('fixture-password');
  await page.getByRole('button', { name: 'Export schedule' }).click();
  await expect(page.locator('#upload-status')).toContainText('No saved schedule');
  expect(exports).toBe(0);
});

test('a malformed CSV upload shows the server diagnostic and keeps the file', async ({ page, appURL, server }) => {
  await page.goto(appURL + '?view=settings');
  await page.locator('#schedule-file').setInputFiles({ name: 'broken.csv', mimeType: 'text/csv', buffer: Buffer.from('not,a,schedule\n1,2,3\n') });
  await page.getByLabel('Upload password').fill(server.uploadPassword);
  const response = page.waitForResponse(r => r.url().includes('/api/upload-schedule'));
  await page.getByRole('button', { name: 'Upload schedule' }).click();
  const result = await response;
  expect(result.status()).toBe(422);
  const error = (await result.json()).error;
  await expect(page.locator('#upload-status')).toHaveText(error.slice(0, 600));
  await expect(page.locator('#chosen-file')).toHaveText('broken.csv');
  await expect(page.getByLabel('Upload password')).toHaveValue('');
});

for (const path of ['server-ended', 'invalid-deep-link']) {
  test(`a terminal query keeps Edit filters in the room sheet, also offline: ${path}`, async ({ page, appURL }) => {
    let ended = false;
    await contract(page, { intercept: async (route, url) => {
      if (!ended || url.pathname === '/api/schedule-info') return false;
      await route.fulfill({ status: 400, json: { error_code: 'window_ended' } });
      return true;
    } });
    if (path === 'invalid-deep-link') await page.goto(appURL + '?view=rooms&at=banana&room=CKB-217');
    else {
      await ready(page, appURL, '?view=rooms&until=14:00');
      ended = true;
      await tapRoom(page, 'CKB', '217');
    }
    const sheet = roomSheet(page);
    await expect(sheet.getByRole('button', { name: 'Edit filters' })).toBeVisible();
    await expect(sheet.locator('#room-status')).not.toContainText(/loading/i);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(status(page)).toHaveAttribute('data-state', path === 'invalid-deep-link' ? 'invalid' : 'window-ended');
    await expect(sheet.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Edit filters' }).click();
    await expect(filterSheet(page)).toBeVisible();
  });
}

test('a device clock past the window still asks the server, which decides', async ({ page, appURL }) => {
  const calls = await contract(page);
  await ready(page, appURL, '?view=rooms&until=14:00');
  // The device now thinks it is 14:05; the server (fixture) is still at 13:00.
  await page.clock.setFixedTime(new Date('2026-10-05T18:05:00Z'));
  const before = calls.length;
  await tapRoom(page, 'CKB', '217');
  await expect(roomSheet(page).locator('#room-status')).toContainText('Free until 2:30');
  expect(calls.slice(before).map(u => u.pathname)).toContain('/api/room/schedule');
  await expect(status(page)).toHaveAttribute('data-state', 'success');
});

test('switching buildings never shows the previous heatmap, and a failed one says unavailable', async ({ page, appURL }) => {
  let fail = false;
  await page.route('**/api/heatmap*', route => (fail ? route.fulfill({ status: 503, json: { error: 'down' } }) : route.fallback()));
  await ready(page, appURL, '?view=dashboard');
  await page.getByRole('button', { name: /^Central Avenue Building/ }).click();
  await expect(buildingPanel(page).locator('.heat-cell').first()).toBeAttached();
  await page.keyboard.press('Escape');
  fail = true;
  await page.getByRole('button', { name: /^Central King Building/ }).click();
  await expect(buildingPanel(page).locator('#building-heatmap')).toContainText(/unavailable/i);
  await expect(buildingPanel(page).locator('.heat-cell')).toHaveCount(0);
  await expect(buildingPanel(page)).toContainText('217');
  await expect(status(page)).toHaveAttribute('data-state', 'success');
});

for (const scenario of ['503', 'offline', 'invalid']) {
  test(`unloaded Saved pins stay unknown after ${scenario}`, async ({ page, appURL }) => {
    await page.addInitScript(() => localStorage.setItem('pinnedRooms', '["CKB|217"]'));
    await page.route('**/api/**', route => (scenario === 'offline' ? route.abort('internetdisconnected') : route.fulfill({ status: 503, json: { error: 'down' } })));
    await page.goto(appURL + '?view=rooms' + (scenario === 'invalid' ? '&at=banana' : ''));
    await expect(status(page)).not.toHaveAttribute('data-state', 'loading');
    await page.getByRole('button', { name: 'Saved', exact: true }).click();
    await expect(list(page)).toContainText('Availability unknown');
    await expect(list(page)).not.toContainText('Not in this schedule');
  });
}

test('building chips count rooms that fit the window, not rooms empty this minute', async ({ page, appURL }) => {
  await ready(page, appURL, '?view=rooms&for=120');
  await expect(page.getByRole('group', { name: 'Building' }).getByRole('button', { name: 'CKB' })).toHaveText(/^CKB\s*1$/);
});

for (const resolves of [false, true]) {
  test(`a first incoherent load retries once and claims nothing retained: resolves=${resolves}`, async ({ page, appURL }) => {
    let rosterCalls = 0;
    await contract(page, { intercept: async (route, url) => {
      if (url.pathname !== '/api/rooms/all') return false;
      rosterCalls++;
      if (resolves && rosterCalls > 1) return false;
      await route.fulfill({ json: rooms, headers: { ...headersFor(url), 'X-Schedule-Version': 'different' } });
      return true;
    } });
    await page.goto(appURL + '?view=rooms');
    await expect.poll(() => rosterCalls).toBe(2);
    await expect(status(page)).toHaveAttribute('data-state', resolves ? 'success' : 'inconsistent');
    if (!resolves) {
      await expect(statusText(page)).not.toContainText(/as of|previous/i);
      await expect(whenBar(page)).not.toContainText('Last known');
    }
    await page.waitForTimeout(150);
    expect(rosterCalls).toBe(2);
  });
}

test('an upload has a longer bounded timeout and warns about an uncertain result without retrying', async ({ page, appURL }) => {
  await page.clock.install({ time: new Date(FETCHED) });
  let calls = 0;
  await contract(page, { intercept: async (route, url) => { if (url.pathname === '/api/upload-schedule') { calls++; return true; } return false; } });
  await page.goto(appURL + '?view=settings');
  await expect(page.getByLabel('Semester')).toBeEnabled();
  await page.locator('#schedule-file').setInputFiles({ name: 'slow.csv', mimeType: 'text/csv', buffer: Buffer.from(VALID_CSV) });
  await page.getByLabel('Upload password').fill('fixture-password');
  await page.getByRole('button', { name: 'Upload schedule' }).click();
  await expect.poll(() => calls).toBe(1);
  await page.clock.fastForward(13000);
  await expect(page.getByRole('button', { name: 'Uploading…' })).toBeDisabled();
  await page.clock.fastForward(120000);
  await expect(page.locator('#upload-status')).toContainText('may have been applied');
  await expect(page.locator('#upload-status')).toContainText('Check the current schedule');
  await expect(page.locator('#chosen-file')).toHaveText('slow.csv');
  await page.waitForTimeout(150);
  expect(calls).toBe(1);
});

test.describe('building counts follow the selected window', () => {
  test.use({ fixtureSchedule: [[
    { building: 'CKB', room: '217', days: [0], time_start: '12:00', time_end: '13:00', capacity: 30, course: 'T 1', title: 'Noon class', instructor: 'y', term: 202690 },
  ], { option: true }] });

  test('with a window, the map and the Buildings list count only rooms free for all of it', async ({ page, appURL, request }) => {
    const api = await (await request.get('/api/buildings?day=Monday&at=11:00&until=16:00')).json();
    expect(api).toEqual([expect.objectContaining({ building: 'CKB', empty_rooms: 1, matching_rooms: 0, total_rooms: 1 })]);
    await page.goto(appURL + '?view=map&day=Monday&at=11:00&until=16:00');
    await expect(status(page)).toHaveAttribute('data-state', 'success');
    await expect(whenBar(page)).toContainText('until 4:00 PM');
    await page.getByLabel('Hide full').uncheck(); // CKB has no room free for the whole window
    const row = page.getByRole('region', { name: 'Building list' }).getByRole('button', { name: /^Central King Building/ });
    await expect(row).toHaveAccessibleName(/0 of 1 rooms free/);
    await expect(page.locator('.map-label[data-code="CKB"]')).toHaveText('CKB · 0');
    await page.goto(appURL + '?day=Monday&at=11:00&until=16:00');
    await expect(status(page)).toHaveAttribute('data-state', 'success');
    await expect(page.locator('#buildings-list')).toContainText('No building has a free room');
    // Without a window, the moment's count is unchanged.
    await page.goto(appURL + '?view=map&day=Monday&at=11:00');
    await expect(status(page)).toHaveAttribute('data-state', 'success');
    await expect(page.getByRole('region', { name: 'Building list' }).getByRole('button', { name: /^Central King Building/ })).toHaveAccessibleName(/1 of 1 rooms free/);
    await expect(page.locator('.map-label[data-code="CKB"]')).toHaveText('CKB · 1');
  });
});

test.describe('exact hyphenated identity and legacy links', () => {
  test.use({ fixtureSchedule: [[
    { building: 'A-B', room: 'C-1', days: [0], time_start: '14:30', time_end: '15:30', capacity: 30, course: 'T 1', title: 'x', instructor: 'y', term: 202690 },
    { building: 'A', room: 'B-C-1', days: [0], time_start: '09:00', time_end: '10:00', capacity: 30, course: 'T 2', title: 'x', instructor: 'y', term: 202690 },
  ], { option: true }] });
  test('roomBuilding roundtrips while legacy first-dash links still work', async ({ page, appURL }) => {
    await page.goto(appURL + '?view=rooms&room=A-B-C-1&roomBuilding=A-B');
    const sheet = roomSheet(page);
    await expect(sheet.locator('.building')).toHaveText('A-B');
    await expect(sheet.locator('#room-title')).toHaveText('C-1');
    await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
    await page.keyboard.press('Escape');
    await tapRoom(page, 'A', 'B-C-1');
    await expect(sheet.locator('.building')).toHaveText('A');
    await expect(page).not.toHaveURL(/roomBuilding/);
    await page.reload();
    await expect(sheet.locator('#room-title')).toHaveText('B-C-1');
    await expect(sheet.locator('.building')).toHaveText('A');
  });
});

test.describe('campus time does not follow the browser time zone', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });
  test('Now, preview and receipt labels stay Eastern', async ({ page, appURL }) => {
    await contract(page);
    await ready(page, appURL);
    await expect(whenBar(page)).toContainText('Now Monday 1:00 PM');
    await expect(statusText(page)).toContainText('Updated 1:00 PM');
  });
});

test('upload and export ask for the password before sending anything', async ({ page, appURL }) => {
  const sent = [];
  page.on('request', r => { if (/\/api\/(upload|export)-schedule/.test(r.url())) sent.push(r.url()); });
  await page.goto(appURL + '?view=settings');
  await page.locator('#schedule-file').setInputFiles({ name: 'ok.csv', mimeType: 'text/csv', buffer: Buffer.from(VALID_CSV) });
  await page.getByRole('button', { name: 'Upload schedule' }).click();
  await expect(page.locator('#upload-status')).toContainText('Enter the upload password');
  await expect(page.getByLabel('Upload password')).toBeFocused();
  await page.locator('#schedule-file').setInputFiles({ name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 'a') });
  await expect(page.locator('#upload-status')).toContainText('The limit is 10 MB');
  expect(sent).toEqual([]);
});

test.describe('cookie notice', () => {
test.use({ cookieChoice: null });
test('the cookie notice records a decline and stays dismissed', async ({ page, appURL }) => {
  await page.goto(appURL);
  const banner = page.locator('#cookie-banner');
  await expect(banner).toBeVisible();
  const posted = page.waitForRequest(r => r.url().endsWith('/privacy/analytics') && r.method() === 'POST');
  await banner.getByRole('button', { name: 'Decline' }).click();
  expect((await posted).postData()).toBe('analytics=off');
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(page.locator('#data-status')).toBeVisible();
  await expect(banner).toBeHidden();
});

test('a decline that never reaches the server keeps the notice open to retry', async ({ page, appURL }) => {
  await page.goto(appURL);
  const banner = page.locator('#cookie-banner');
  await page.route('**/privacy/analytics', route => route.abort('connectionreset'));
  await banner.getByRole('button', { name: 'Decline' }).click();
  await expect(banner.getByRole('alert')).toContainText("Couldn't save");
  await expect(banner).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('rf_cookie_consent'))).toBeNull();
  await page.unroute('**/privacy/analytics');
  await banner.getByRole('button', { name: 'Decline' }).click();
  await expect(banner).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('rf_cookie_consent'))).toBe('declined');
});

test.describe('Global Privacy Control', () => {
  test('a browser sending GPC is never asked', async ({ page, appURL }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }));
    await page.goto(appURL);
    await expect(page.locator('#data-status')).toBeVisible();
    await expect(page.locator('#cookie-banner')).toBeHidden();
  });
});
});
