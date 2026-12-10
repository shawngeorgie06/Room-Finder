// Local (engine.js) answers and their confirmation by the server, against the
// real Flask fixture. A held confirmation lets each test see the local answer
// first, then control what the server says.
const { test, expect } = require('./fixtures');
const { status, list, roomRow, roomSheet, buildingPanel, filterSheet, settled } = require('./helpers');

// A live local answer needs a clock sample clear of a minute boundary.
test.use({ fixtureNow: '2026-10-05T17:00:20.000Z' });

/** Matches only the first request for a path: a panel opening's own batch, not a later refresh. */
function firstOf(path) {
  let taken = false;
  return url => (url.pathname === path && !taken ? (taken = true) : false);
}

function gate() {
  let open;
  const opened = new Promise(resolve => { open = resolve; });
  return { open, opened };
}

/** Load the app and wait until its engine copy of the schedule is in place. */
async function localReady(page, appURL, query = '?view=rooms') {
  const engineCopy = page.waitForResponse(r => new URL(r.url()).pathname === '/api/schedule-data' && r.status() === 200);
  await page.goto(appURL + query);
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  await engineCopy;
  await page.waitForTimeout(50); // parse and index on the main thread
}

/** Hold matching requests until released; returns {held, release, seen}. */
async function hold(page, match) {
  const g = gate();
  const seen = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (!match(url)) return route.fallback();
    seen.push(url);
    await g.opened;
    try { await route.fallback(); } catch { /* the page abandoned it */ }
  });
  return { seen, release: g.open };
}

async function setFrom(page, time) {
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await filterSheet(page).getByLabel('From (Eastern)').fill(time);
  await filterSheet(page).getByRole('button', { name: 'Apply' }).click();
}

async function countMutations(locator) {
  await locator.evaluate(el => {
    window.__mutations = 0;
    new MutationObserver(records => { window.__mutations += records.length; })
      .observe(el, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  return () => locator.page().evaluate(() => window.__mutations);
}

test('a room opens instantly from the local copy, scrolled to now, and agreement changes nothing on screen', async ({ page, appURL }) => {
  await localReady(page, appURL);
  const { seen, release } = await hold(page, url => url.pathname === '/api/room/schedule');
  const requests = [];
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/')) requests.push(pathname);
  });
  await roomRow(page, 'CKB', '217').click();
  const sheet = roomSheet(page);
  // Shown while the server's answer is still held.
  await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
  await expect(sheet.locator('[data-now-marker]')).toHaveText('Now · 1:00 PM');
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0].searchParams.get('at')).toBe('13:00');
  const mutations = await countMutations(sheet);
  const confirmed = page.waitForResponse(r => new URL(r.url()).pathname === '/api/room/schedule');
  release();
  await confirmed;
  await page.waitForTimeout(250);
  expect(await mutations()).toBe(0);
  expect(requests).toEqual(['/api/room/schedule']);
});

test('a filter change answers locally, and agreement leaves the list untouched', async ({ page, appURL }) => {
  await localReady(page, appURL);
  await expect(list(page)).not.toContainText('FMH');
  const { seen, release } = await hold(page, url => url.searchParams.get('at') === '15:00');
  await setFrom(page, '15:00');
  // FMH 101's class ends at 2:00, so at 3:00 it is free: the local answer is on screen.
  await expect(roomRow(page, 'FMH', '101')).toBeVisible();
  await expect(page.locator('#data-status .moment')).toContainText('Planning for Monday 3:00 PM');
  await expect.poll(() => seen.length).toBeGreaterThanOrEqual(3);
  const mutations = await countMutations(list(page));
  release();
  await expect.poll(() => page.evaluate(() => document.querySelector('#data-status-text').textContent)).not.toContain('updating');
  await page.waitForTimeout(250);
  expect(await mutations()).toBe(0);
  await expect(status(page)).toHaveAttribute('data-state', 'success');
});

test('when the server rejects the local answer, its answer replaces it', async ({ page, appURL }) => {
  await localReady(page, appURL);
  const g = gate();
  await page.route('**/api/room/schedule*', async route => {
    await g.opened;
    const response = await route.fetch();
    const body = await response.json();
    // The server knows better: someone is in the room now.
    await route.fulfill({ response, json: { ...body, empty: false, occupied_now: true, available_from_min: 900, available_until_min: null, minutes_until_next: null } });
  });
  await roomRow(page, 'CKB', '217').click();
  await expect(roomSheet(page).locator('#room-status')).toContainText('Free until 2:30');
  g.open();
  await expect(roomSheet(page).locator('#room-status')).toContainText('In use until 3:00');
  await expect(roomSheet(page).locator('#room-status')).not.toContainText('Free until 2:30');
});

test('a 503 during confirmation drops the local answer', async ({ page, appURL }) => {
  await localReady(page, appURL);
  const g = gate();
  await page.route('**/api/room/schedule*', async route => { await g.opened; await route.fulfill({ status: 503, json: { error: 'down' } }); });
  await roomRow(page, 'CKB', '217').click();
  const sheet = roomSheet(page);
  await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
  g.open();
  await expect(sheet.locator('#room-status')).toContainText('Schedule unavailable');
  await expect(sheet.locator('#room-status')).not.toContainText('Free until');
  await expect(sheet.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(status(page)).toHaveAttribute('data-state', 'error');
});

test('a newer refresh supersedes a pending confirmation, shows no guess while in flight, and the late answer never lands', async ({ page, appURL }) => {
  await localReady(page, appURL);
  const g = gate();
  const late = [];
  // Only the opening's room confirmation is held, and it would lie if it ever landed.
  const first = firstOf('/api/room/schedule');
  await page.route('**/api/room/schedule*', async route => {
    const url = new URL(route.request().url());
    if (!first(url)) return route.fallback();
    late.push(url);
    await g.opened;
    try {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), empty: false, occupied_now: true, available_from_min: 999 } });
    } catch { /* abandoned by the page */ }
  });
  const sheet = roomSheet(page);
  await roomRow(page, 'CKB', '217').click();
  await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
  await expect.poll(() => late.length).toBe(1);
  // The refresh is held too: while it is in flight nothing unconfirmed is on screen.
  const { seen, release } = await hold(page, url => url.pathname === '/api/rooms/all');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => seen.length).toBe(1);
  await expect(sheet.locator('#room-status')).toContainText('Loading');
  await expect(sheet.locator('#room-status')).not.toContainText('Free until');
  await expect(sheet.locator('[data-now-marker]')).toHaveCount(0);
  await page.waitForTimeout(200);
  await expect(sheet.locator('#room-status')).not.toContainText('Free until');
  release();
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
  g.open();
  await page.waitForTimeout(300);
  await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
  await expect(sheet.locator('#room-status')).not.toContainText('In use');
});

test('a visibility refresh during a held room confirmation never re-guesses from the old engine', async ({ page, appURL, request, server }) => {
  await localReady(page, appURL);
  const { release } = await hold(page, firstOf('/api/room/schedule'));
  const sheet = roomSheet(page);
  await roomRow(page, 'CKB', '217').click();
  await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
  // An upload makes the room occupied now.
  const csv = 'Term,Course,Title,Days,Times,Location,Max,Instructor,Delivery Mode\n'
    + '202690,TEST 101,Moved class,M,12:00 PM - 3:00 PM,CKB 217,30,Test Instructor,Face-to-Face\n';
  const upload = await request.post('/api/upload-schedule', {
    multipart: { password: server.uploadPassword, file: { name: 'moved.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) } },
  });
  expect(upload.status()).toBe(200);
  const { seen, release: releaseRefresh } = await hold(page, url => url.pathname === '/api/rooms/all');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => seen.length).toBe(1);
  await expect(sheet.locator('#room-status')).not.toContainText('Free until');
  await page.waitForTimeout(200);
  await expect(sheet.locator('#room-status')).not.toContainText('Free until');
  releaseRefresh();
  await expect(sheet.locator('#room-status')).toContainText('In use until 3:00');
  release();
  await page.waitForTimeout(300);
  await expect(sheet.locator('#room-status')).toContainText('In use until 3:00');
});

test('a late successful answer after an offline event never restores the guess or success', async ({ page, appURL }) => {
  await localReady(page, appURL);
  const { seen, release } = await hold(page, url => url.searchParams.get('at') === '15:00');
  await setFrom(page, '15:00');
  await expect(roomRow(page, 'FMH', '101')).toBeVisible();
  await expect.poll(() => seen.length).toBeGreaterThanOrEqual(3);
  // The event alone: the connection still works, so the held answers can succeed.
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(status(page)).toHaveAttribute('data-state', 'offline');
  await expect(roomRow(page, 'FMH', '101')).toHaveCount(0);
  release();
  await page.waitForTimeout(400);
  await expect(status(page)).toHaveAttribute('data-state', 'offline');
  await expect(roomRow(page, 'FMH', '101')).toHaveCount(0);
  await expect(page.locator('#data-status .moment')).toContainText('Last known Monday 1:00 PM');
});

test('going offline mid-confirmation drops the local answer at once', async ({ page, appURL, context }) => {
  await localReady(page, appURL);
  const { seen, release } = await hold(page, url => url.searchParams.get('at') === '15:00');
  await setFrom(page, '15:00');
  await expect(roomRow(page, 'FMH', '101')).toBeVisible();
  await expect.poll(() => seen.length).toBeGreaterThanOrEqual(3);
  await context.setOffline(true);
  // Back to the last confirmed answer (1:00 PM, when FMH 101 is in use), labelled as such.
  await expect(roomRow(page, 'FMH', '101')).toHaveCount(0);
  await expect(list(page)).toContainText('CKB 217');
  await expect(status(page)).toHaveAttribute('data-state', 'offline');
  await expect(page.locator('#data-status .moment')).toContainText('Last known Monday 1:00 PM');
  await expect(page.locator('#data-status-text')).toContainText('These results are for your previous filters');
  release();
  await page.waitForTimeout(300);
  await expect(roomRow(page, 'FMH', '101')).toHaveCount(0);
  await context.setOffline(false);
});

test('a room removed by an upload is reported once the server is asked', async ({ page, appURL, request, server }) => {
  const copies = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/schedule-data') copies.push(r); });
  await localReady(page, appURL);
  const csv = 'Term,Course,Title,Days,Times,Location,Max,Instructor,Delivery Mode\n'
    + '202690,TEST 999,Replacement,M,1:00 PM - 2:00 PM,CKB 999,10,Test Instructor,Face-to-Face\n';
  const upload = await request.post('/api/upload-schedule', {
    multipart: { password: server.uploadPassword, file: { name: 'replacement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) } },
  });
  expect(upload.status()).toBe(200);
  // The page still has the old schedule and answers from it at first.
  const { release } = await hold(page, firstOf('/api/room/schedule'));
  await roomRow(page, 'CKB', '217').click();
  const sheet = roomSheet(page);
  await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
  release();
  await expect(sheet.locator('#room-status')).toContainText('Not in this schedule');
  await expect(sheet.locator('#room-status')).toContainText('it stays saved');
  await page.keyboard.press('Escape');
  await expect(list(page)).not.toContainText('217');
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  // The contradicted engine copy is fetched again, and later local answers come from the new schedule.
  await expect.poll(() => copies.length).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(100);
  // The opening's commit contradicted the guess, so local answers wait for the
  // next live commit that did not (store invariant 3): the periodic refresh.
  const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === '/api/rooms/all');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await refreshed;
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  const { seen, release: release2 } = await hold(page, url => url.searchParams.get('at') === '15:00');
  await setFrom(page, '15:00');
  await expect(roomRow(page, 'CKB', '999')).toBeVisible();
  await expect(list(page)).not.toContainText('2020');
  await expect.poll(() => seen.length).toBeGreaterThanOrEqual(1);
  release2();
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  await expect(roomRow(page, 'CKB', '999')).toBeVisible();
});

test('an old heatmap is withheld while the building shows availability from the new schedule', async ({ page, appURL, request, server }) => {
  await localReady(page, appURL, '?view=dashboard');
  const old = await request.get('/api/heatmap?building=CKB');
  const csv = 'Term,Course,Title,Days,Times,Location,Max,Instructor,Delivery Mode\n'
    + '202690,TEST 101,Moved class,M,12:00 PM - 3:00 PM,CKB 217,30,Test Instructor,Face-to-Face\n'
    + '202690,TEST 104,Synthetic hyphenated room,M,4:00 PM - 5:00 PM,CKB G-08,20,Test Instructor,Face-to-Face\n';
  const upload = await request.post('/api/upload-schedule', {
    multipart: { password: server.uploadPassword, file: { name: 'moved.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) } },
  });
  expect(upload.ok()).toBe(true);
  const g = gate();
  let heatCalls = 0;
  await page.route('**/api/heatmap*', async route => {
    heatCalls++;
    await g.opened;
    await route.fulfill({ response: old });
  });
  const rosterCalls = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/rooms/all') rosterCalls.push(r); });
  await page.getByRole('button', { name: /^Central King Building/ }).click();
  const panel = buildingPanel(page);
  g.open();
  await expect(panel.locator('#building-heatmap')).toContainText('Weekly schedule unavailable');
  await expect(panel.locator('.heat-cell')).toHaveCount(0);
  // The heatmap is checked with the rows it was asked with: retried once, then reported.
  await expect.poll(() => rosterCalls.length).toBe(2);
  expect(heatCalls).toBe(2);
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  await expect(panel.locator('.stats')).toContainText('1 free');
  await expect(panel.locator('button[data-room="217"]')).toContainText('In use');
});

test('reopening a room asks the server again, and a newer schedule replaces the kept answer', async ({ page, appURL, request, server }) => {
  await localReady(page, appURL);
  const detailCalls = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/room/schedule') detailCalls.push(new URL(r.url())); });
  const sheet = roomSheet(page);
  const confirmed = page.waitForResponse(r => new URL(r.url()).pathname === '/api/room/schedule');
  await roomRow(page, 'CKB', '217').click();
  await confirmed;
  await expect(sheet.locator('#room-status')).toContainText('Free until 2:30');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  // Another client moves the class to noon-3:00 PM before the next periodic refresh.
  const csv = 'Term,Course,Title,Days,Times,Location,Max,Instructor,Delivery Mode\n'
    + '202690,TEST 101,Moved class,M,12:00 PM - 3:00 PM,CKB 217,30,Test Instructor,Face-to-Face\n'
    + '202690,TEST 102,Synthetic morning class,M,9:00 AM - 10:00 AM,CAB 2020,60,Test Instructor,Face-to-Face\n';
  const upload = await request.post('/api/upload-schedule', {
    multipart: { password: server.uploadPassword, file: { name: 'moved.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) } },
  });
  expect(upload.status()).toBe(200);
  const before = detailCalls.length;
  const roster = await hold(page, url => url.pathname === '/api/rooms/all');
  const answer = page.waitForResponse(r => new URL(r.url()).pathname === '/api/room/schedule');
  await roomRow(page, 'CKB', '217').click();
  expect((await (await answer).json()).occupied_now).toBe(true);
  await expect.poll(() => roster.seen.length).toBe(1);
  await expect(sheet.locator('#room-status')).toHaveText('Loading…');
  expect(detailCalls[before].searchParams.get('at')).toBe('13:00');
  roster.release();
  await expect.poll(() => detailCalls.length).toBeGreaterThan(before);
  await expect(sheet.locator('#room-status')).toContainText('In use until 3:00');
  await expect(sheet.locator('#room-status')).not.toContainText('Free until');
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  expect(detailCalls.slice(before).map(url => url.searchParams.get('at'))).toEqual(['13:00', null]);
});

test('a versioned malformed heatmap falls back without a rendering error', async ({ page, appURL }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await localReady(page, appURL, '?view=dashboard');
  await page.route('**/api/heatmap*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { error: 'Unexpected heatmap' } });
  });
  await page.getByRole('button', { name: /^Central King Building/ }).click();
  const panel = buildingPanel(page);
  await expect(panel.locator('#building-heatmap')).toHaveText('Weekly schedule unavailable.');
  await expect(panel.locator('.stats')).toContainText('2 free');
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  expect(errors).toEqual([]);
});

test('a heatmap 503 suspends guessing: reopening shows no guessed week while the next request is held', async ({ page, appURL }) => {
  await localReady(page, appURL, '?view=dashboard');
  const g = gate();
  let calls = 0;
  await page.route('**/api/heatmap*', async route => {
    calls += 1;
    if (calls === 1) return route.fulfill({ status: 503, json: { error: 'down' } });
    await g.opened;
    try { await route.fallback(); } catch { /* the page abandoned it */ }
  });
  const panel = buildingPanel(page);
  await page.getByRole('button', { name: /^Central King Building/ }).click();
  await expect(panel.locator('#building-heatmap')).toContainText('Weekly schedule unavailable');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: /^Central King Building/ }).click();
  await expect.poll(() => calls).toBe(2);
  await page.waitForTimeout(150);
  await expect(panel.locator('.heat-cell')).toHaveCount(0);
  g.open();
  await expect(panel.locator('.heat-cell').first()).toBeAttached();
});

test.describe('a long room schedule', () => {
  // A class every 25 minutes from 7:00 to 12:50, then 2:00 to 5:20: the 1:00 marker is far down.
  const classes = [];
  for (let m = 420; m + 20 <= 770; m += 25) classes.push(m);
  for (let m = 840; m + 20 <= 1040; m += 25) classes.push(m);
  const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  test.use({ fixtureSchedule: [[
    ...classes.map((m, i) => ({ building: 'CKB', room: '217', days: [0], time_start: hhmm(m), time_end: hhmm(m + 20), capacity: 30, course: `LONG ${100 + i}`, title: 'Long day', instructor: 'Test Instructor', term: 202690 })),
    { building: 'FMH', room: '101', days: [0], time_start: '12:30', time_end: '14:00', capacity: 45, course: 'TEST 103', title: 'Synthetic occupied class', instructor: 'Test Instructor', term: 202690 },
  ], { option: true }] });

  test('after a failed confirmation and a successful Retry, the room opens scrolled to now again', async ({ page, appURL }) => {
    await localReady(page, appURL);
    const g = gate();
    let failing = true;
    await page.route('**/api/room/schedule*', async route => {
      if (!failing) return route.fallback();
      await g.opened;
      await route.fulfill({ status: 503, json: { error: 'down' } });
    });
    const sheet = roomSheet(page);
    const scroller = sheet.locator('#room-classes');
    await roomRow(page, 'CKB', '217').click();
    await expect(sheet.locator('[data-now-marker]')).toBeVisible();
    await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
    g.open();
    await expect(sheet.locator('#room-status')).toContainText('Schedule unavailable');
    failing = false;
    await sheet.getByRole('button', { name: 'Retry' }).click();
    await expect(sheet.locator('[data-now-marker]')).toHaveText('Now · 1:00 PM');
    await settled(sheet);
    await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
    const inView = await scroller.evaluate(el => {
      const mark = el.querySelector('[data-now-marker]').getBoundingClientRect(), box = el.getBoundingClientRect();
      return mark.top >= box.top - 1 && mark.bottom <= box.bottom + 1;
    });
    expect(inView).toBe(true);
  });
});
