const { test, expect } = require('./fixtures');
const { settled, contract, status, list, roomRow, roomSheet, buildingPanel, filterSheet, finder, ready, tapRoom } = require('./helpers');

const contains = (page, locator) => locator.evaluate(el => el.contains(document.activeElement));
const filtersButton = page => page.getByRole('button', { name: 'Filters', exact: true });

test('finder to room keeps the finder underneath, traps focus and returns to the same row', async ({ page, appURL }) => {
  await ready(page, appURL, '?view=dashboard');
  const trigger = page.getByRole('button', { name: /Find a free room/ });
  await trigger.click();
  const sheet = finder(page);
  await expect(sheet).toBeVisible();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  expect(await contains(page, sheet)).toBe(true);
  const row = roomRow(sheet, 'CKB', '217');
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(roomSheet(page)).toBeVisible();
  await expect(page.locator('#finder-sheet')).toHaveAttribute('inert', '');
  await page.keyboard.press('Shift+Tab');
  expect(await contains(page, roomSheet(page))).toBe(true);
  await page.keyboard.press('Tab');
  expect(await contains(page, roomSheet(page))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeVisible();
  await expect(page.locator('#finder-sheet')).not.toHaveAttribute('inert', '');
  await expect(row).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('building to room closes only the top sheet and returns focus across a refresh', async ({ page, appURL }) => {
  await ready(page, appURL, '?view=dashboard');
  const building = page.getByRole('button', { name: /^Central King Building/ });
  await building.click();
  await expect(buildingPanel(page)).toHaveAccessibleName('Building CKB');
  const tile = buildingPanel(page).getByRole('button', { name: /^Room 217/ });
  await tile.focus();
  await page.keyboard.press('Enter');
  await expect(roomSheet(page)).toBeVisible();
  await expect(page.locator('#building-panel')).toHaveAttribute('inert', '');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  await page.keyboard.press('Escape');
  await expect(tile).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(building).toBeFocused();
});

const TILE_ROOMS = [
  ['101', { empty: false, minutes_until_next: null, available_from_min: 840 }],
  ['102', { empty: true, minutes_until_next: null }],
  ['103', { empty: true, minutes_until_next: 12, available_until_min: 792 }],
  ['104', { empty: true, minutes_until_next: 95, available_until_min: 875 }],
  ['105', { empty: true, minutes_until_next: 5 }],
  ['2020', { empty: true, minutes_until_next: 135, available_until_min: 915 }],
  ['G-12', { empty: true, minutes_until_next: undefined }],
].map(([room, facts]) => ({ building: 'CKB', room, floor: null, capacity: 20, matches_requested_window: true, ...facts }));

for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 375, height: 812 }]) {
  test(`building panel groups rooms by floor and tile text fits at ${viewport.width}`, async ({ page, appURL }) => {
    await page.setViewportSize(viewport);
    await contract(page, { rooms: TILE_ROOMS });
    await ready(page, appURL, '?view=dashboard');
    await page.getByLabel('Hide full').uncheck();
    await page.getByRole('button', { name: /^CKB Hall/ }).click();
    const panel = buildingPanel(page);
    // Rooms with no recorded floor group by room number, never under one catch-all heading.
    await expect(panel.locator('[data-floor-head]')).toHaveCount(3);
    await expect(panel.locator('[data-floor-head]').first()).toContainText('Ground floor');
    await expect(panel).toContainText('Floor 1');
    await expect(panel).toContainText('Floor 2');
    await settled(panel);
    const overflowing = await panel.locator('button[data-room]').evaluateAll(buttons => buttons.filter(btn => {
      const range = document.createRange();
      range.selectNodeContents(btn.lastElementChild);
      const text = range.getBoundingClientRect(), tile = btn.getBoundingClientRect();
      return text.right > tile.right - 1 || text.left < tile.left;
    }).map(btn => btn.dataset.room));
    expect(overflowing).toEqual([]);
    await panel.getByLabel(/Find a room number/).fill('20');
    await expect(panel.locator('button[data-room]')).toHaveCount(1);
    await expect(panel.locator('[data-floor-head]')).toHaveCount(1);
  });

  test(`filter draft: apply, cancel, reset and a bounded room sheet at ${viewport.width}`, async ({ page, appURL }, info) => {
    await page.setViewportSize(viewport);
    await ready(page, appURL);
    const trigger = filtersButton(page);
    await trigger.click();
    const sheet = filterSheet(page);
    await sheet.getByLabel('From (Eastern)').fill('13:00');
    await sheet.getByLabel('Until (Eastern)').fill('15:00');
    await page.keyboard.press('Escape');
    await expect(page).not.toHaveURL(/until=/);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(sheet.getByLabel('Until (Eastern)')).toHaveValue('');
    await sheet.getByLabel('From (Eastern)').fill('13:00');
    await sheet.getByLabel('Until (Eastern)').fill('12:00');
    await sheet.getByRole('button', { name: 'Apply' }).click();
    await expect(sheet.getByLabel('Until (Eastern)')).toBeFocused();
    await expect(sheet.getByRole('alert')).toContainText('after');
    await sheet.getByLabel('Until (Eastern)').fill('15:00');
    await sheet.getByRole('button', { name: 'Apply' }).click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/until=15%3A00/);
    await expect(list(page)).not.toContainText('217');
    await expect(page.locator('#data-status .moment')).toContainText('until 3:00 PM');
    await trigger.click();
    await sheet.getByRole('button', { name: 'Reset' }).click();
    await expect(page).toHaveURL(/until=/);
    await sheet.getByRole('button', { name: 'Apply' }).click();
    await expect(page).not.toHaveURL(/until=/);
    await expect(list(page)).toContainText('217');
    await page.screenshot({ animations: 'disabled', path: info.outputPath(`filters-applied-${viewport.width}.png`) });
    await tapRoom(page, 'CKB', '217');
    await settled(roomSheet(page));
    const box = await roomSheet(page).boundingBox();
    expect(box.width).toBeLessThanOrEqual(Math.min(480, viewport.width));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ animations: 'disabled', path: info.outputPath(`detail-${viewport.width}.png`) });
  });
}

test('keyboard boundaries, stacked Escape and phone geometry', async ({ page, appURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await ready(page, appURL, '?view=dashboard');
  await page.getByRole('button', { name: /Find a free room/ }).click();
  const close = page.getByRole('button', { name: 'Close finder' });
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  expect(await contains(page, finder(page))).toBe(true);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  await roomRow(finder(page), 'CKB', '217').click();
  await expect(roomSheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(finder(page)).toBeVisible();
  await expect(roomSheet(page)).toBeHidden();
});

test('a refresh leaves a dirty draft and its focused field alone; Cancel discards it', async ({ page, appURL }) => {
  await ready(page, appURL);
  await filtersButton(page).click();
  const end = filterSheet(page).getByLabel('Until (Eastern)');
  await end.fill('15:00');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(status(page)).toHaveAttribute('data-state', 'success');
  await expect(end).toHaveValue('15:00');
  await expect(end).toBeFocused();
  await filterSheet(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page).not.toHaveURL(/until=/);
});

test('Edit filters on a terminal query opens the correction sheet and recovers', async ({ page, appURL }) => {
  await ready(page, appURL, '?view=rooms&at=banana', 'invalid');
  await status(page).getByRole('button', { name: 'Edit filters' }).click();
  const sheet = filterSheet(page);
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('From (Eastern)').fill('13:00');
  await sheet.getByRole('button', { name: 'Apply' }).click();
  await expect(status(page)).toHaveAttribute('data-state', 'success');
});

test('one live region, and no chatter from an unchanged periodic refresh', async ({ page, appURL }) => {
  await page.clock.install({ time: new Date('2026-10-05T17:00:00Z') });
  const calls = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/rooms/all') calls.push(r.url()); });
  await ready(page, appURL);
  await expect(page.locator('[role="status"], [aria-live]')).toHaveCount(1);
  await page.evaluate(() => {
    window.messages = [];
    new MutationObserver(() => window.messages.push(document.getElementById('announcer').textContent))
      .observe(document.getElementById('announcer'), { childList: true, subtree: true, characterData: true });
  });
  const before = calls.length;
  await page.clock.fastForward(60001);
  await expect.poll(() => calls.length).toBeGreaterThan(before);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.messages)).toEqual([]);
});

test("a building's heatmap says Loading while it is pending, never another building's", async ({ page, appURL }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await contract(page, { intercept: async (route, url) => { if (url.pathname === '/api/heatmap') await held; return false; } });
  await ready(page, appURL, '?view=dashboard');
  await page.getByRole('button', { name: /^CKB Hall/ }).click();
  await expect(buildingPanel(page).locator('#building-heatmap')).toHaveText('Loading the week…');
  release();
  await expect(buildingPanel(page).locator('.heat-cell').first()).toBeAttached();
});

test('phone filter sheet: 44px targets, focus in, Apply, Reset and Escape, focus back', async ({ page, appURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, appURL);
  const trigger = filtersButton(page);
  const tb = await trigger.boundingBox();
  expect(tb.x).toBeGreaterThanOrEqual(0);
  expect(tb.x + tb.width).toBeLessThanOrEqual(390);
  expect(tb.height).toBeGreaterThanOrEqual(44);
  const summary = page.locator('#data-status .moment');
  expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await trigger.click();
  const sheet = filterSheet(page);
  await expect(sheet).toHaveAttribute('aria-modal', 'true');
  await settled(sheet);
  expect(await contains(page, sheet)).toBe(true);
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  for (const name of ['Apply', 'Reset', 'Cancel']) {
    const b = await sheet.getByRole('button', { name, exact: true }).boundingBox();
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.y + b.height).toBeLessThanOrEqual(844);
  }
  await sheet.getByLabel('Day', { exact: true }).selectOption('Monday');
  await sheet.getByLabel('From (Eastern)').fill('13:00');
  await sheet.getByLabel('Free for at least').selectOption('60');
  await sheet.getByLabel('Only rooms free for the rest of the day').check();
  await sheet.getByRole('button', { name: 'Apply' }).click();
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(summary).toContainText('Planning for Monday 1:00 PM');
  await expect(page).toHaveURL(/freeAllDay=1/);
  await trigger.click();
  await expect(sheet.getByLabel('Only rooms free for the rest of the day')).toBeChecked();
  await sheet.getByRole('button', { name: 'Reset' }).click();
  await expect(sheet.getByLabel('Day', { exact: true })).toHaveValue('');
  await expect(sheet.getByLabel('Only rooms free for the rest of the day')).not.toBeChecked();
  await expect(sheet.getByRole('alert')).toHaveText('');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(/freeAllDay=1/); // Escape discarded the reset
});

test('phone room sheet: one-line title, 44px tools in a row, the answer before the schedule', async ({ page, appURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, appURL);
  await tapRoom(page, 'CKB', 'G-08');
  const sheet = roomSheet(page);
  await expect(sheet.locator('#room-status')).toContainText('Free until 4:00');
  await settled(sheet);
  expect(await sheet.locator('#room-title').evaluate(el => el.scrollWidth <= el.clientWidth
    && el.getBoundingClientRect().height < parseFloat(getComputedStyle(el).lineHeight) * 1.5)).toBe(true);
  const tools = await sheet.locator('.tools button').evaluateAll(els => els.map(e => e.getBoundingClientRect().toJSON()));
  expect(tools).toHaveLength(3);
  for (const b of tools) {
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    expect(Math.abs(b.y - tools[0].y)).toBeLessThan(2);
  }
  const order = await page.evaluate(() => ['#room-status', '.timeline', '#room-classes'].map(s => document.querySelector(s).getBoundingClientRect().top));
  expect(order[0]).toBeLessThan(order[1]);
  expect(order[1]).toBeLessThan(order[2]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const box = await sheet.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(844 + 1);
  expect(Math.round(box.width)).toBe(390);
});

test('desktop room sheet is a side panel, not full width', async ({ page, appURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await ready(page, appURL);
  await tapRoom(page, 'CKB', '217');
  await settled(roomSheet(page));
  const box = await roomSheet(page).boundingBox();
  expect(box.width).toBeLessThanOrEqual(480);
  expect(box.width).toBeGreaterThan(360);
  expect(Math.round(box.x + box.width)).toBe(1440);
  expect(Math.round(box.height)).toBe(1000);
  await page.keyboard.press('Escape');
  await expect(roomSheet(page)).toBeHidden();
});

test('filter sheet at 390: dialog semantics, alert for errors, focus returns', async ({ page, appURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, appURL);
  const trigger = filtersButton(page);
  await trigger.click();
  const sheet = filterSheet(page);
  expect(await sheet.getAttribute('aria-hidden')).toBe('false');
  await expect(page.locator('#filter-error')).toHaveAttribute('role', 'alert');
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await expect(sheet).not.toHaveAttribute('inert', '');
  await sheet.getByLabel('From (Eastern)').fill('14:00');
  await sheet.getByLabel('Until (Eastern)').fill('13:00');
  await sheet.getByRole('button', { name: 'Apply' }).click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel('Until (Eastern)')).toBeFocused();
  await expect(page).not.toHaveURL(/at=14/);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(sheet.getByLabel('From (Eastern)')).toHaveValue('');
  await expect(sheet.getByLabel('Until (Eastern)')).toHaveValue('');
});

test('a shared room link and a saved pin survive a round trip', async ({ page, appURL, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await ready(page, appURL, '?view=rooms&day=Monday&at=13:00');
  await tapRoom(page, 'CKB', 'G-08');
  const pin = roomSheet(page).getByRole('button', { name: 'Save room' });
  await pin.click();
  await expect(roomSheet(page).getByRole('button', { name: 'Unsave room' })).toHaveAttribute('aria-pressed', 'true');
  await roomSheet(page).getByRole('button', { name: 'Copy link to this room' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('room=CKB-G-08');
  expect(link).toContain('day=Monday');
  await page.goto(link);
  await expect(roomSheet(page)).toBeVisible();
  await expect(roomSheet(page).locator('#room-title')).toHaveText('G-08');
  await expect(roomSheet(page).locator('.building')).toContainText('CKB');
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/room=/);
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  await expect(list(page)).toContainText('G-08');
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('pinnedRooms')))).toEqual(['CKB|G-08']);
});

test('slash focuses search on desktop; Escape closes its suggestions; Enter opens the match', async ({ page, appURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page, appURL, '?view=dashboard');
  await page.keyboard.press('/');
  const box = page.getByRole('combobox', { name: 'Search rooms and buildings' });
  await expect(box).toBeFocused();
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await box.fill('CKB 217');
  await box.press('Enter');
  await expect(roomSheet(page)).toBeVisible();
  await expect(roomSheet(page).locator('#room-title')).toHaveText('217');
});

test('phones get a bottom tab bar and full-screen search; desktops a sidebar', async ({ page, appURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, appURL, '?view=dashboard');
  const tabs = page.getByRole('navigation', { name: 'Primary' });
  await expect(tabs).toHaveCount(1);
  const bar = await tabs.boundingBox();
  expect(Math.round(bar.y + bar.height)).toBe(844);
  await tabs.getByRole('button', { name: 'Rooms' }).click();
  await expect(tabs.getByRole('button', { name: 'Rooms' })).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/view=rooms/);
  await page.getByRole('button', { name: 'Search rooms and buildings' }).click();
  const search = page.getByRole('dialog', { name: 'Search rooms and buildings' });
  await expect(search.getByRole('combobox')).toBeFocused();
  await search.getByRole('combobox').fill('Central');
  await search.getByRole('option', { name: /^CKB Central King/ }).click();
  await expect(buildingPanel(page)).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('Escape');
  const side = page.getByRole('navigation', { name: 'Primary' });
  expect((await side.boundingBox()).x).toBeLessThan(250);
});

test('reduced motion turns off sheet animation', async ({ page, appURL }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ready(page, appURL);
  await tapRoom(page, 'CKB', '217');
  const duration = await roomSheet(page).evaluate(el => parseFloat(getComputedStyle(el).animationDuration));
  expect(duration).toBeLessThan(0.01);
});

test.describe('long identifiers at 320px', () => {
  test.use({ fixtureSchedule: [[
    { building: 'CKB', room: 'FITCENTR', days: [0], time_start: '16:00', time_end: '17:00', capacity: 30, course: 'T 1', title: 'x', instructor: 'y', term: 202690 },
    { building: 'SCIENCE-AND-TECHNOLOGY-CENTER-ANNEX', room: '217', days: [0], time_start: '16:00', time_end: '17:00', capacity: 30, course: 'T 2', title: 'x', instructor: 'y', term: 202690 },
  ], { option: true }] });

  for (const width of [320, 390]) {
    test(`at ${width}px rows and the room sheet never clip or squeeze the room identifier`, async ({ page, appURL }) => {
      await page.addInitScript(() => localStorage.setItem('pinnedRooms', JSON.stringify(['SCIENCE-AND-TECHNOLOGY-CENTER-ANNEX|OLD217'])));
      await page.setViewportSize({ width, height: 700 });
      await ready(page, appURL);
      const fits = locator => locator.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientWidth > 0);
      const oneLine = locator => locator.evaluate(el => el.getBoundingClientRect().height < parseFloat(getComputedStyle(el).lineHeight) * 1.5);
      const check = async () => {
        for (const row of await page.locator('#rooms-list li').all()) {
          const title = row.locator('.title');
          expect(await fits(title)).toBe(true);
          expect(await oneLine(title)).toBe(true);
          const button = await row.locator('button.row').boundingBox();
          const status = await row.locator('.status').boundingBox();
          expect(status.x).toBeGreaterThanOrEqual(button.x);
          expect(status.x + status.width).toBeLessThanOrEqual(button.x + button.width + 0.5);
        }
      };
      await expect(page.locator('#rooms-list li', { hasText: 'FITCENTR' })).toBeVisible();
      await check();
      await page.goto(appURL + '?view=rooms&saved=1');
      await expect(page.locator('#rooms-list')).toContainText('Not in this schedule');
      await check();
      await page.goto(appURL + '?view=rooms');
      await tapRoom(page, 'CKB', 'FITCENTR');
      const sheet = roomSheet(page);
      await settled(sheet);
      expect(await fits(sheet.locator('#room-title'))).toBe(true);
      expect(await oneLine(sheet.locator('#room-title'))).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
});
