const { expect } = require('./fixtures');

// Explicit additive backend contract for frontend-boundary tests. Responses are
// fulfilled here; /api/schedule-data is not, so the browser's engine copy is the
// real fixture schedule with a different version and never answers locally.
const FETCHED = '2026-10-05T17:00:00.000Z';
const rooms = [
  { building: 'CKB', room: '217', floor: 2, empty: true, minutes_until_next: 90, capacity: 30,
    matches_requested_window: true, available_from_min: 780, available_until_min: 870 },
  { building: 'CKB', room: 'G-08', floor: 0, empty: false, minutes_until_next: null, capacity: 20,
    matches_requested_window: false, available_from_min: 900, available_until_min: null },
  { building: 'FMH', room: '101', floor: 1, empty: true, minutes_until_next: null, capacity: 20,
    matches_requested_window: true, available_from_min: 780, available_until_min: null },
];
function detail(room, query) {
  return { ...room, occupied_now: !room.empty, weekday: query.get('day') || 'Monday', now_min: 780,
    next_class: null, next_free_window: null,
    classes: room.empty ? [] : [{ start_min: 720, end_min: 900, is_current: true, course: 'CS "A"', title: 'Systems <intro>', instructor: "O'Neil — 李" }] };
}
function headersFor(url, options = {}) {
  return {
    'X-Query-Day': url.searchParams.get('day') || 'Monday', 'X-Query-Time': url.searchParams.get('at') || '13:00',
    'X-Query-Timezone': 'America/New_York', 'X-Query-Preview': url.searchParams.has('day') || url.searchParams.has('at') ? '1' : '0',
    'X-Schedule-Version': options.version || 'v1',
    'X-Room-Finder-Fetched-At': typeof options.fetchedAt === 'function' ? options.fetchedAt() : options.fetchedAt || FETCHED,
    'X-Room-Finder-Cache': options.offline ? 'offline' : 'network',
  };
}
async function contract(page, options = {}) {
  const calls = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/schedule-data') return route.fallback();
    calls.push(url);
    if (options.intercept && await options.intercept(route, url)) return;
    const roster = typeof options.rooms === 'function' ? options.rooms(url) : options.rooms || rooms;
    let data;
    if (url.pathname === '/api/rooms/all') data = roster;
    else if (url.pathname === '/api/rooms') data = roster.filter(r => r.empty && r.matches_requested_window && (!url.searchParams.get('building') || r.building === url.searchParams.get('building')));
    else if (url.pathname === '/api/buildings') data = [...new Set(roster.map(r => r.building))].map(building => {
      const list = roster.filter(r => r.building === building), free = list.filter(r => r.empty).length;
      return { building, total_rooms: list.length, empty_rooms: free, occupied_rooms: list.length - free, occupancy_pct: (list.length - free) / list.length * 100,
        matching_rooms: list.filter(r => r.matches_requested_window).length, building_metadata: { name: `${building} Hall`, coordinates: options.coordinates?.[building] ?? null } };
    });
    else if (url.pathname === '/api/room/schedule') {
      const room = roster.find(r => r.building === url.searchParams.get('building') && r.room === url.searchParams.get('room'));
      if (!room) return route.fulfill({ status: 404, json: { error: 'Room not found' }, headers: headersFor(url, options) });
      data = detail(room, url.searchParams);
    } else if (url.pathname === '/api/schedule-info') data = { semester: 'Fall 2026', status: 'current', has_classes_today: true, entries: 3, buildings: 2, rooms: 3, schedule_version: options.version || 'v1' };
    else if (url.pathname === '/api/heatmap') data = { building: url.searchParams.get('building'), days: [[0, 1], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]], hours: [7, 8], total_rooms: 2 };
    else if (url.pathname === '/api/terms') data = [{ term: 202690, semester: 'Fall 2026', filename: 'Course_Schedule_202690.csv', active: true }];
    else return route.fallback();
    await route.fulfill({ json: data, headers: headersFor(url, options) });
  });
  return calls;
}

const status = page => page.locator('#data-status');
const list = page => page.locator('#rooms-list');
const roomRow = (page, building, room) => page.getByRole('button', { name: new RegExp(`^${escape(building)} ${escape(room)},`) });
const roomSheet = page => page.getByRole('dialog', { name: /^Room / });
const buildingPanel = page => page.getByRole('dialog', { name: /^Building / });
const filterSheet = page => page.getByRole('dialog', { name: 'Time and filters' });
const finder = page => page.getByRole('dialog', { name: 'Find a free room' });
function escape(text) { return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

async function ready(page, appURL, query = '?view=rooms', state = 'success') {
  await page.goto(appURL + query);
  await expect(status(page)).toHaveAttribute('data-state', state);
}

/** Open a room the way a person does: tap its row in the Rooms list. */
async function tapRoom(page, building, room) {
  await roomRow(page, building, room).first().click();
  await expect(roomSheet(page)).toBeVisible();
}

// Sheets slide in; geometry checks must wait for their transitions to finish.
async function settled(locator) {
  await locator.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))));
}

module.exports = { settled, FETCHED, rooms, detail, contract, headersFor, status, list, roomRow, roomSheet, buildingPanel, filterSheet, finder, ready, tapRoom };
