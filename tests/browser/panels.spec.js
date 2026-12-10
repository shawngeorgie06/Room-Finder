// Opening a panel asks the server for it, a 404 is part of a coherent
// snapshot, and a building panel counts "free" one way. Real Flask fixture.
const { test, expect } = require('./fixtures');
const { status, roomSheet, buildingPanel, list, roomRow, settled } = require('./helpers');

const HEADER = 'Term,Course,Title,Days,Times,Location,Max,Instructor,Delivery Mode\n';

async function upload(request, server, csv) {
  const response = await request.post('/api/upload-schedule', {
    multipart: { password: server.uploadPassword, file: { name: 'upload.csv', mimeType: 'text/csv', buffer: Buffer.from(HEADER + csv) } },
  });
  expect(response.status()).toBe(200);
}

test('reopening a building asks the server, and a newer schedule replaces the kept rows and week', async ({ page, appURL, request, server }) => {
  const heatCalls = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/heatmap') heatCalls.push(r); });
  await page.goto(appURL + '?view=dashboard');
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  const open = () => page.getByRole('button', { name: /^Central King Building/ }).click();
  const panel = buildingPanel(page);
  const week = page.waitForResponse(r => new URL(r.url()).pathname === '/api/heatmap');
  await open();
  await week;
  const tile = panel.locator('button[data-room="217"]');
  await expect(tile).toContainText('Until 2:30');
  await expect(panel.locator('.heat-cell').first()).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  // Another client moves CKB 217's class to noon-3:00 PM before the next periodic refresh.
  await upload(request, server,
    '202690,TEST 101,Moved class,M,12:00 PM - 3:00 PM,CKB 217,30,Test Instructor,Face-to-Face\n'
    + '202690,TEST 104,Synthetic hyphenated room,M,4:00 PM - 5:00 PM,CKB G-08,20,Test Instructor,Face-to-Face\n');
  const before = heatCalls.length;
  await open();
  await expect.poll(() => heatCalls.length).toBeGreaterThan(before);
  await expect(tile).toContainText('In use');
  await expect(tile).not.toContainText('Until 2:30');
  await expect(status(page)).toHaveAttribute('data-state', 'success');
});

test('reopening a building removed by an upload asks for its current availability, and its rows go', async ({ page, appURL, request, server }) => {
  const rosterCalls = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/rooms/all') rosterCalls.push(r); });
  await page.goto(appURL + '?view=dashboard');
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  const open = () => page.getByRole('button', { name: /^Central King Building/ }).click();
  const panel = buildingPanel(page);
  await open();
  const tile = panel.locator('button[data-room="217"]');
  await expect(tile).toContainText('Until 2:30');
  await expect(panel.locator('.stats')).toContainText('2 free');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  // A replacement schedule with only FMH, before the periodic refresh.
  await upload(request, server,
    '202690,TEST 103,Synthetic occupied class,M,12:30 PM - 2:00 PM,FMH 101,45,Test Instructor,Face-to-Face\n');
  const before = rosterCalls.length;
  const heat = page.waitForResponse(r => new URL(r.url()).pathname === '/api/heatmap');
  await open();
  expect((await heat).status()).toBe(404);
  await expect.poll(() => rosterCalls.length).toBeGreaterThan(before); // like master: the open asks for the roster
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  await expect(tile).toHaveCount(0);
  await expect(panel.locator('.stats')).not.toContainText('2 free');
  await expect(panel).not.toContainText('Until 2:30');
  await expect(panel.locator('#building-heatmap')).toContainText('Weekly schedule unavailable');
});

test('a 404 for a room from the old schedule is not committed beside rows from the new one', async ({ page, appURL, request, server }) => {
  // Hold everything but the room's detail, so the upload lands between them.
  let open;
  const opened = new Promise(resolve => { open = resolve; });
  const detail = page.waitForResponse(r => new URL(r.url()).pathname === '/api/room/schedule');
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (!['/api/rooms', '/api/rooms/all', '/api/buildings', '/api/schedule-info'].includes(url.pathname)) return route.fallback();
    await opened;
    try { await route.fallback(); } catch { /* the page abandoned it */ }
  });
  await page.goto(appURL + '?view=rooms&room=CKB-999');
  expect((await detail).status()).toBe(404);
  await upload(request, server,
    '202690,TEST 101,Synthetic afternoon class,M,2:30 PM - 3:30 PM,CKB 217,30,Test Instructor,Face-to-Face\n'
    + '202690,TEST 999,Added room,M,4:00 PM - 5:00 PM,CKB 999,10,Test Instructor,Face-to-Face\n');
  open();
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  const sheet = roomSheet(page);
  await expect(sheet.locator('#room-status')).toContainText('Free until 4:00');
  await expect(sheet.locator('#room-status')).not.toContainText('Not in this schedule');
  await page.keyboard.press('Escape');
  await expect(roomRow(list(page), 'CKB', '999')).toBeVisible();
});

test.describe('a building panel with a time window', () => {
  // CKB's only room is free at 11:00 AM but has a class at noon.
  test.use({ fixtureSchedule: [[
    { building: 'CKB', room: '217', days: [0], time_start: '12:00', time_end: '13:00', capacity: 30, course: 'TEST 101', title: 'Noon class', instructor: 'Test Instructor', term: 202690 },
    { building: 'FMH', room: '101', days: [0], time_start: '18:00', time_end: '19:00', capacity: 30, course: 'TEST 103', title: 'Evening class', instructor: 'Test Instructor', term: 202690 },
  ], { option: true }] });

  test('header, floor and tiles agree on what "free" means', async ({ page, appURL }) => {
    await page.goto(appURL + '?view=dashboard&day=Monday&at=11:00&until=16:00');
    await expect(status(page)).toHaveAttribute('data-state', 'success');
    await page.getByLabel('Hide full').uncheck();
    await page.getByRole('button', { name: /^Central King Building/ }).click();
    const panel = buildingPanel(page);
    const stats = panel.locator('.stats');
    await expect(stats).toContainText('0 free');
    // The floor counts the same rooms as the header: free for the whole window.
    await expect(panel.locator('[data-floor-head]')).toHaveCount(1);
    await expect(panel.locator('[data-floor-head]')).toContainText('0 free');
    const tile = panel.locator('button[data-room="217"]');
    await expect(tile).not.toHaveClass(/\bfree\b|\bsoon\b/);
    await expect(tile).toHaveAccessibleName(/Not free for your whole window/);
    // Said on the tile too, not only to assistive technology, and it fits at 390 px.
    await expect(tile.locator('.tile-note')).toHaveText('Not whole window');
    await page.setViewportSize({ width: 390, height: 844 });
    await settled(panel);
    const fits = await tile.evaluate(el => [...el.querySelectorAll('span')].every(s => s.scrollWidth <= s.clientWidth + 1)
      && el.scrollWidth <= el.clientWidth + 1);
    expect(fits).toBe(true);
    // "In use" is about the start of the window, and says so.
    await expect(stats).toContainText('0 in use at 11:00 AM');
  });
});
