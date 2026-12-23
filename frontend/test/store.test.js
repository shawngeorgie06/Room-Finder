import { describe, it, expect, beforeEach } from 'vitest';
import { createStore, visible, canonical, same, FRESH_MS, CLOCK_MAX_AGE_MS } from '../src/lib/store.js';
import { BASE_ROOMS, NOW, dataset, deferred, engineFor, fakeServer, tick } from './helpers.js';
import { R, Engine } from '../src/lib/shared.js';

const LIVE = Object.freeze({ day: '', at: '', for: 0, until: '', building: '' });
const PREVIEW = Object.freeze({ day: 'Monday', at: '15:00', for: 0, until: '', building: '' });
const rooms = snapshot => snapshot.rooms.map(r => `${r.building} ${r.room}`).sort();

let clock, skew, server, engine, online, store; // clock: true (monotonic, server) time; skew: device wall clock error
function make({ engineData = server.data } = {}) {
  engine = engineFor(engineData);
  store = createStore({ request: server.request, engine, now: () => clock + skew, mono: () => clock, online: () => online, query: LIVE });
  return store;
}
async function loaded() {
  make();
  await store.setTarget({});
  expect(store.state.phase).toBe('success');
  return store;
}

beforeEach(() => {
  clock = NOW;
  skew = 0;
  online = true;
  server = fakeServer(dataset('v1', BASE_ROOMS), { now: () => clock + skew, mono: () => clock, serverNow: () => clock });
});

describe('canonical JSON', () => {
  it('ignores key order but not values or array order', () => {
    expect(canonical({ b: 1, a: [1, { d: 2, c: 3 }] })).toBe(canonical({ a: [1, { c: 3, d: 2 }], b: 1 }));
    expect(canonical({ a: [1, 2] })).not.toBe(canonical({ a: [2, 1] }));
    expect(canonical({ a: null })).not.toBe(canonical({ a: 0 }));
  });
});

describe('first load', () => {
  it('commits the server answer with no local layer and learns the server clock', async () => {
    make();
    const pending = store.setTarget({});
    expect(store.state.provisional).toBeNull();
    expect(store.state.phase).toBe('loading');
    await pending;
    const { confirmed, provisional, phase, offset } = store.state;
    expect(provisional).toBeNull();
    expect(phase).toBe('success');
    expect(offset).toBe(0);
    expect(confirmed.version).toBe('v1');
    expect(confirmed.context).toMatchObject({ day: 'Monday', at: '13:00', preview: false });
    expect(rooms(confirmed)).toEqual(['CAB 2020', 'CKB 217', 'CKB G-08']);
    expect(engine.wanted).toContain('v1');
  });
});

describe('local answers', () => {
  it('answer a filter change at once, then promote on agreement keeping object identity', async () => {
    await loaded();
    const hold = deferred();
    server.hooks.before = () => hold.promise;
    const pending = store.setTarget({ query: PREVIEW });
    const local = store.state.provisional;
    expect(local).not.toBeNull();
    expect(visible(store.state)).toBe(local);
    expect(local.context).toMatchObject({ day: 'Monday', at: '15:00', preview: true });
    expect(rooms(local)).toEqual(['CAB 2020', 'CKB G-08', 'FMH 101']);
    hold.resolve();
    await pending;
    const { confirmed, provisional } = store.state;
    expect(provisional).toBeNull();
    for (const panel of ['rooms', 'roster', 'buildings']) expect(confirmed[panel]).toBe(local[panel]);
    expect(confirmed.local).toBe(false);
    expect(confirmed.query).toEqual(PREVIEW);
  });

  it('a room tap answers locally, then asks the server for that room alone at the minute on screen', async () => {
    await loaded();
    const shown = store.state.confirmed;
    const before = server.calls.length;
    const pending = store.setTarget({ room: { building: 'FMH', room: '101' } });
    const local = store.state.provisional;
    expect(local.detail).toMatchObject({ building: 'FMH', room: '101' });
    expect(local.detail.data.occupied_now).toBe(true);
    await pending;
    const asked = server.calls.slice(before);
    expect(asked.map(u => u.pathname)).toEqual(['/api/room/schedule']);
    expect([asked[0].searchParams.get('day'), asked[0].searchParams.get('at')]).toEqual(['Monday', '13:00']);
    expect(store.state.confirmed.detail).toBe(local.detail);
    for (const panel of ['rooms', 'roster', 'buildings', 'context', 'version']) expect(store.state.confirmed[panel]).toBe(shown[panel]);
  });

  it('opening a building answers its heatmap locally and confirms it', async () => {
    await loaded();
    const pending = store.setTarget({ building: 'CKB' });
    expect(store.state.provisional.heatmap).toMatchObject({ building: 'CKB', version: 'v1' });
    await pending;
    expect(store.state.confirmed.heatmap.data.total_rooms).toBe(2);
  });

  it('closing a sheet asks nothing and keeps the confirmed snapshot', async () => {
    await loaded();
    await store.setTarget({ room: { building: 'CKB', room: '217' } });
    const before = server.calls.length;
    const confirmed = store.state.confirmed;
    await store.setTarget({ room: null });
    expect(server.calls.length).toBe(before);
    expect(store.state.confirmed).toBe(confirmed);
  });
});

describe('the provisional layer is dropped atomically', () => {
  it('when the server disagrees, its answer replaces every disagreeing panel', async () => {
    await loaded();
    server.data = dataset('v1', BASE_ROOMS.map(r => r.room === '2020'
      ? { ...r, classes: [{ days: [0], start: '14:00', end: '16:00' }] } : r));
    const pending = store.setTarget({ query: PREVIEW });
    expect(rooms(store.state.provisional)).toContain('CAB 2020');
    await pending;
    expect(store.state.provisional).toBeNull();
    expect(rooms(store.state.confirmed)).not.toContain('CAB 2020');
  });

  it('when the server rejects the request', async () => {
    await loaded();
    const before = store.state.confirmed;
    server.hooks.before = () => { throw Object.assign(new Error('ended'), { kind: 'window-ended', status: 400 }); };
    const pending = store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).not.toBeNull();
    await pending;
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed).toBe(before);
    expect(store.state.phase).toBe('window-ended');
  });

  it('when confirmation fails with a 503', async () => {
    await loaded();
    const before = store.state.confirmed;
    server.hooks.before = u => { if (u.pathname === '/api/room/schedule') throw Object.assign(new Error('down'), { kind: 'error', status: 503 }); };
    const pending = store.setTarget({ room: { building: 'CKB', room: '217' } });
    expect(store.state.provisional.detail.data).not.toBeNull();
    await pending;
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed).toBe(before);
    expect(store.state.phase).toBe('error');
    expect(visible(store.state).detail).toBeNull();
  });

  it('when a newer request supersedes the pending confirmation', async () => {
    await loaded();
    const first = deferred();
    server.hooks.before = u => (u.searchParams.get('at') === '15:00' ? first.promise : null);
    const older = store.setTarget({ query: PREVIEW });
    const olderLocal = store.state.provisional;
    expect(olderLocal.query.at).toBe('15:00');
    const newer = store.setTarget({ query: { ...PREVIEW, at: '09:30' } });
    expect(store.state.provisional).not.toBe(olderLocal);
    expect(store.state.provisional.query.at).toBe('09:30');
    await newer;
    first.resolve();
    await older;
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed.query.at).toBe('09:30');
  });

  it('when a plain refresh supersedes a pending room confirmation', async () => {
    await loaded();
    const hold = deferred();
    server.hooks.before = u => (u.pathname === '/api/room/schedule' ? hold.promise : null);
    store.setTarget({ room: { building: 'CKB', room: '217' } });
    const roomLocal = store.state.provisional;
    expect(roomLocal.detail).not.toBeNull();
    server.hooks.before = null;
    const refresh = store.refresh();
    expect(store.state.provisional).not.toBe(roomLocal);
    await refresh;
    hold.resolve();
    await tick();
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed.detail.data.room).toBe('217');
  });

  it('when the browser goes offline mid-confirmation', async () => {
    await loaded();
    const hold = deferred();
    server.hooks.before = () => hold.promise;
    const before = store.state.confirmed;
    const pending = store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).not.toBeNull();
    online = false;
    store.goOffline();
    expect(store.state.provisional).toBeNull();
    expect(visible(store.state)).toBe(before);
    expect(store.state.phase).toBe('offline');
    hold.reject(Object.assign(new Error('Could not reach the server.'), { kind: 'offline' }));
    await pending;
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed).toBe(before);
  });

  it('when a room answer comes from another schedule version, and the stale engine is not trusted again', async () => {
    await loaded();
    server.data = dataset('v2', BASE_ROOMS.filter(r => r.room !== '217'));
    let resolveFull;
    const fullDone = new Promise(resolve => { resolveFull = resolve; });
    server.hooks.after = (u, packet) => { if (u.pathname === '/api/schedule-info') resolveFull(); return packet; };
    const pending = store.setTarget({ room: { building: 'CKB', room: '217' } });
    expect(store.state.provisional.detail.data).not.toBeNull();
    await pending;
    await fullDone;
    await tick();
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed.version).toBe('v2');
    expect(store.state.confirmed.detail).toMatchObject({ building: 'CKB', room: '217', data: null });
    // Engine still holds v1: no local answers until it catches up.
    expect(store.localAllowed()).toBe(false);
    expect(engine.wanted).toContain('v2');
    engine.swap(server.data);
    // The commit contradicted the guess, so it does not lift the suspension itself.
    expect(store.localAllowed()).toBe(false);
    await store.refresh();
    expect(store.localAllowed()).toBe(true);
  });

  it('when a heatmap comes from another schedule version', async () => {
    await loaded();
    server.hooks.after = (u, packet) => (u.pathname === '/api/heatmap' ? { ...packet, version: 'v9' } : packet);
    const pending = store.setTarget({ building: 'CKB' });
    expect(store.state.provisional.heatmap).not.toBeNull();
    await pending;
    await tick(); await tick();
    expect(store.state.provisional).toBeNull();
    // The heatmap is retried once with the batch, then is only unavailable:
    // never committed beside rows of another version, never blocking them.
    expect(server.calls.filter(u => u.pathname === '/api/heatmap')).toHaveLength(2);
    expect(store.state.phase).toBe('success');
    expect(store.state.confirmed.heatmap).toMatchObject({ building: 'CKB', version: 'v1', data: null, failed: true });
  });
});

describe('the local-answer gate', () => {
  it('refuses a snapshot older than 90 s', async () => {
    await loaded();
    clock = NOW + FRESH_MS + 1;
    store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).toBeNull();
  });

  it('refuses when the engine copy is another version or missing', async () => {
    make({ engineData: dataset('v0', BASE_ROOMS) });
    await store.setTarget({});
    store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).toBeNull();
    make({ engineData: null });
    await store.setTarget({});
    store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).toBeNull();
  });

  it('refuses without a known server clock', async () => {
    server.hooks.after = (u, packet) => ({ ...packet, serverTime: null });
    await loaded();
    expect(store.state.offset).toBeNull();
    store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).toBeNull();
  });

  it('refuses while the browser is offline', async () => {
    await loaded();
    online = false;
    store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).toBeNull();
  });

  it('refuses on top of an offline replay', async () => {
    server.hooks.after = (u, packet) => ({ ...packet, cache: 'offline', serverTime: null });
    make();
    await store.setTarget({});
    expect(store.state.confirmed.offline).toBe(true);
    expect(store.state.phase).toBe('offline');
    store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).toBeNull();
  });

  it('uses the server clock, not the device clock, for a live local answer', async () => {
    await loaded();
    // The device runs two hours fast; the server is still at 13:00.
    store.setTarget({});
    const offset = store.state.offset;
    expect(offset).toBe(0);
    clock = NOW + 2 * 3600_000;
    server.hooks.after = (u, packet) => ({ ...packet, serverTime: NOW, receivedAt: clock, receivedMono: clock });
    await store.refresh();
    expect(store.state.offset).toBe(-2 * 3600_000);
    clock = NOW + 2 * 3600_000 + 1000;
    store.setTarget({ query: { ...LIVE, for: 30 } });
    expect(store.state.provisional?.context).toMatchObject({ at: '13:00', preview: false });
  });
});

describe('ended windows are decided by the server', () => {
  it('a window that has ended on the device clock is still sent to the server', async () => {
    await loaded();
    server.fixedServerNow = NOW;
    clock = NOW + 3 * 3600_000; // device thinks it is 16:00; the server says 13:00
    const ask = store.setTarget({ query: { ...LIVE, until: '14:00' } });
    expect(store.state.phase).not.toBe('window-ended');
    await ask;
    expect(store.state.phase).toBe('success');
    expect(store.state.confirmed.query.until).toBe('14:00');
  });

  it('an engine rejection never becomes a local answer', async () => {
    await loaded();
    // Server clock 15:00 per the offset, but the server itself still accepts 14:00.
    server.hooks.after = (u, packet) => ({ ...packet, serverTime: NOW + 2 * 3600_000, receivedAt: clock });
    await store.refresh();
    server.hooks.after = null;
    const pending = store.setTarget({ query: { ...LIVE, until: '14:00' } });
    expect(store.state.provisional).toBeNull();
    await pending;
    expect(store.state.phase).toBe('success');
  });

  it('only rejects locally what any server clock would reject', async () => {
    await loaded();
    await store.setTarget({ query: { ...LIVE, at: '14:00', until: '13:00' } });
    expect(store.state.phase).toBe('invalid');
    await store.setTarget({ query: { ...LIVE, until: '00:00' } });
    expect(store.state.phase).toBe('window-ended');
  });
});

describe('a room tap after a live window ends', () => {
  it('goes to the server for the whole screen, which reports the ended window', async () => {
    await loaded();
    await store.setTarget({ query: { ...LIVE, until: '13:01' } });
    expect(store.state.phase).toBe('success');
    clock += 60_000; // 13:01:20 on the server: the window has ended
    const before = server.calls.length;
    await store.setTarget({ room: { building: 'FMH', room: '101' } });
    expect(server.calls.slice(before).map(u => u.pathname)).not.toEqual(['/api/room/schedule']);
    expect(store.state.phase).toBe('window-ended');
  });
});

describe('coherence', () => {
  it('retries a mixed-version answer once, then reports it without publishing', async () => {
    make();
    server.hooks.after = (u, packet) => (u.pathname === '/api/rooms/all' ? { ...packet, version: 'other' } : packet);
    await store.setTarget({});
    expect(store.state.phase).toBe('inconsistent');
    expect(store.state.confirmed).toBeNull();
    expect(server.calls.filter(u => u.pathname === '/api/rooms/all')).toHaveLength(2);
  });

  it('a late answer from an older generation never commits', async () => {
    await loaded();
    const hold = deferred();
    server.hooks.before = u => (u.searchParams.get('at') === '09:00' ? hold.promise : null);
    const older = store.setTarget({ query: { ...PREVIEW, at: '09:00' } });
    await store.setTarget({ query: PREVIEW });
    hold.resolve();
    await older;
    expect(store.state.confirmed.query.at).toBe('15:00');
  });
});

describe('engine source', async () => {
  const { createEngineSource } = await import('../src/lib/engine-source.js');
  it('loads a new version at once, rate-limits repeats, and revalidates by ETag', async () => {
    let t = 0;
    const requests = [];
    let body = dataset('v1', BASE_ROOMS);
    const fetchImpl = async (url, init) => {
      requests.push(init.headers['If-None-Match'] || null);
      if (init.headers['If-None-Match'] === `"${body.version}"`) return new Response(null, { status: 304 });
      return new Response(JSON.stringify(body), { headers: { ETag: `"${body.version}"` } });
    };
    const source = createEngineSource({ fetchImpl, now: () => t, defer: fn => fn() });
    source.want('v1');
    await tick();
    expect(source.version()).toBe('v1');
    source.want('v1');
    expect(requests).toHaveLength(1);
    source.want('v2'); // the server moved on; our copy is still v1
    await tick();
    expect(requests).toEqual([null, '"v1"']);
    source.want('v2'); // same request again within the window: skipped
    expect(requests).toHaveLength(2);
    body = dataset('v2', BASE_ROOMS.slice(1));
    t = 10_001;
    source.want('v2');
    await tick();
    expect(source.version()).toBe('v2');
    expect(source.index().rooms).toHaveLength(3);
  });
});

// ── Review round: refreshes are network-only, and rollback suspends guessing ──
const ROOM = { building: 'CKB', room: '217' };
const OCCUPIED_217 = () => dataset('v1', BASE_ROOMS.map(r => (r.room === '217'
  ? { ...r, classes: [{ days: [0], start: '12:00', end: '15:00' }] } : r)));
const failWith = (kind, status) => Object.assign(new Error(kind), { kind, status });

describe('only a direct interaction answers locally', () => {
  it('a refresh during a held room confirmation never re-guesses from the old engine', async () => {
    await loaded();
    const hold = deferred();
    server.hooks.before = u => (u.pathname === '/api/room/schedule' && u.searchParams.get('at') === '13:00' ? hold.promise : null);
    store.setTarget({ room: ROOM });
    expect(visible(store.state).detail.data.occupied_now).toBe(false); // the guess
    // An upload makes the room occupied; then the page becomes visible again.
    server.data = OCCUPIED_217();
    const refreshHold = deferred();
    server.hooks.before = u => (u.pathname === '/api/room/schedule' && !u.searchParams.get('at') ? refreshHold.promise : null);
    const refresh = store.refresh();
    expect(store.state.provisional).toBeNull();
    expect(visible(store.state).detail).toBeNull(); // nothing for this room until the server says
    refreshHold.resolve();
    await refresh;
    hold.resolve();
    await tick();
    expect(store.state.provisional).toBeNull();
    expect(visible(store.state).detail.data.occupied_now).toBe(true);
  });

  it('reconnecting is network-only too', async () => {
    await loaded();
    const hold = deferred();
    server.hooks.before = () => hold.promise;
    store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).not.toBeNull();
    online = false; store.goOffline();
    online = true;
    const back = store.goOnline();
    expect(store.state.provisional).toBeNull();
    hold.resolve();
    await back;
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed.query).toEqual(PREVIEW);
  });

  it('a coherence retry never shows a guess, even with mixed versions on a delayed retry', async () => {
    await loaded();
    const rosterCalls = () => server.calls.filter(u => u.pathname === '/api/rooms/all').length;
    const base = rosterCalls();
    let attempt = 0;
    const retryHold = deferred();
    server.hooks.after = (u, packet) => (u.pathname === '/api/rooms/all' && attempt++ === 0 ? { ...packet, version: 'other' } : packet);
    server.hooks.before = u => (u.pathname === '/api/rooms/all' && attempt === 1 ? retryHold.promise : null);
    const pending = store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).not.toBeNull(); // the user's own guess, at first
    await tick(); await tick();
    expect(rosterCalls() - base).toBe(2);
    expect(store.state.provisional).toBeNull(); // the retry is under way, network-only
    expect(visible(store.state).query).toEqual(LIVE);
    retryHold.resolve();
    await pending;
    await tick();
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed.query).toEqual(PREVIEW);
  });

  it('a window that expires during a coherence retry ends without a guess', async () => {
    await loaded();
    let attempt = 0;
    server.hooks.after = (u, packet) => (u.pathname === '/api/rooms/all' && attempt++ === 0 ? { ...packet, version: 'other' } : packet);
    const pending = store.setTarget({ query: { ...LIVE, until: '14:00' } });
    expect(store.state.provisional).not.toBeNull();
    server.fixedServerNow = NOW + 3 * 3600_000; // by the retry, 14:00 has passed on the server
    const seen = [];
    const off = store.subscribe(s => seen.push(s.provisional));
    await pending;
    await tick(); await tick();
    off();
    expect(seen.slice(1).every(p => p === null)).toBe(true);
    expect(store.state.phase).toBe('window-ended');
  });
});

describe('a guess taken back suspends local answers', () => {
  it('after a failed confirmation, until a live full commit', async () => {
    await loaded();
    server.hooks.before = u => { if (u.pathname === '/api/room/schedule') throw failWith('error', 503); };
    await store.setTarget({ room: ROOM });
    expect(store.suspended).toBe(true);
    server.hooks.before = null;
    store.setTarget({ room: { building: 'CKB', room: 'G-08' } });
    expect(store.state.provisional).toBeNull();
    await store.refresh();
    expect(store.suspended).toBe(false);
    store.setTarget({ room: { building: 'CAB', room: '2020' } });
    expect(store.state.provisional).not.toBeNull();
  });

  it('a same-version room disagreement distrusts the engine copy until a fresh one arrives', async () => {
    await loaded();
    server.data = OCCUPIED_217(); // same version label, different answer
    const pending = store.setTarget({ room: ROOM });
    expect(store.state.provisional.detail.data.occupied_now).toBe(false);
    await pending;
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed.detail.data.occupied_now).toBe(true);
    expect(engine.refetches).toBe(1);
    await store.refresh();
    expect(store.suspended).toBe(false);
    expect(store.localAllowed()).toBe(false); // same copy: still distrusted
    store.setTarget({ room: { building: 'FMH', room: '101' } });
    expect(store.state.provisional).toBeNull();
    engine.swap(server.data); // a fresh copy of the same version
    expect(store.localAllowed()).toBe(true);
  });

  it('a filter answer the server contradicts suspends until the next live commit', async () => {
    await loaded();
    server.data = dataset('v1', BASE_ROOMS.map(r => r.room === '2020'
      ? { ...r, classes: [{ days: [0], start: '14:00', end: '16:00' }] } : r));
    await store.setTarget({ query: PREVIEW });
    expect(store.suspended).toBe(true);
    engine.swap(server.data);
    store.setTarget({ query: { ...PREVIEW, at: '16:30' } });
    expect(store.state.provisional).toBeNull(); // the contradicting commit does not lift it
    await tick(); await tick();
    expect(store.suspended).toBe(false);
  });
});

describe('going offline is final for requests in flight', () => {
  it('a late successful answer after `offline` never restores success', async () => {
    await loaded();
    const hold = deferred();
    server.hooks.before = () => hold.promise;
    const before = store.state.confirmed;
    const pending = store.setTarget({ query: PREVIEW });
    store.goOffline(); // navigator.onLine still says true: the requests can succeed
    expect(store.state.phase).toBe('offline');
    hold.resolve();
    await pending;
    await tick();
    expect(store.state.phase).toBe('offline');
    expect(store.state.provisional).toBeNull();
    expect(store.state.confirmed).toBe(before);
  });
});

describe('a failed heatmap is asked for again', () => {
  it('reopening a building after a 503 requests its heatmap again', async () => {
    await loaded();
    server.hooks.before = u => { if (u.pathname === '/api/heatmap') throw failWith('error', 503); };
    await store.setTarget({ building: 'CKB' });
    expect(store.state.confirmed.heatmap).toMatchObject({ building: 'CKB', data: null, failed: true });
    await store.setTarget({ building: '' });
    server.hooks.before = null;
    const before = server.calls.length;
    await store.setTarget({ building: 'CKB' });
    expect(server.calls.slice(before).map(u => u.pathname)).toContain('/api/heatmap');
    expect(store.state.confirmed.heatmap.data.total_rooms).toBe(2);
  });

  it('and so does a refresh with the building open', async () => {
    await loaded();
    server.hooks.before = u => { if (u.pathname === '/api/heatmap') throw failWith('error', 503); };
    await store.setTarget({ building: 'CKB' });
    server.hooks.before = null;
    await store.refresh();
    expect(store.state.confirmed.heatmap.data.total_rooms).toBe(2);
  });
});

describe('the server clock', () => {
  const T1430 = Date.parse('2026-10-05T18:30:00.000Z'); // CKB 217's class starts at 14:30 Eastern

  it('keeps the best sample: a slow late answer does not skew "now" across a class boundary', async () => {
    clock = T1430 - 5 * 60_000; // 14:25, a quick exchange: offset 0 ± 0.5 s
    await loaded();
    expect(store.state.offset).toBe(0);
    // A refresh sent at 2:29:56 and stamped 3 s before 2:30 arrives at 2:30:02.
    server.hooks.after = (u, packet) => ({ ...packet, serverTime: T1430 - 3000, sentAt: T1430 - 4000, receivedAt: T1430 + 2000, sentMono: T1430 - 4000, receivedMono: T1430 + 2000 });
    clock = T1430 + 2000;
    await store.refresh();
    server.hooks.after = null;
    expect(store.state.offset).toBe(0); // the slow sample (± 3.5 s) lost to the quick one
    clock = T1430 + 3000; // 2:30:03 on both clocks; "latest arrival wins" would say 2:29:58
    store.setTarget({ query: { ...LIVE, for: 30 } });
    const local = store.state.provisional;
    expect(local.context.at).toBe('14:30');
    expect(local.roster.find(r => r.room === '217').empty).toBe(false);
  });

  it('refuses a live local answer when the doubt about "now" spans a minute boundary', async () => {
    // Only a slow sample: offset ± 2.5 s.
    clock = T1430 - 30_000;
    server.hooks.after = (u, packet) => ({ ...packet, sentAt: clock - 4000, sentMono: clock - 4000 });
    await loaded();
    clock = T1430 - 1000; // 2:29:59 ± 2.5 s
    store.setTarget({ query: { ...LIVE, for: 30 } });
    expect(store.state.provisional).toBeNull();
    // A fixed day and time does not depend on the clock at all.
    store.setTarget({ query: PREVIEW });
    expect(store.state.provisional).not.toBeNull();
  });

  it('refuses a live answer exactly on a minute boundary, even with a perfect sample', async () => {
    clock = NOW - 20_000; // 13:00:00.000
    await loaded();
    store.setTarget({ query: { ...LIVE, for: 30 } });
    expect(store.state.provisional).toBeNull();
  });

  it('replaces an old sample as it ages, and one the device clock contradicts', async () => {
    await loaded();
    clock = NOW + CLOCK_MAX_AGE_MS + 1;
    server.hooks.after = (u, packet) => ({ ...packet, sentAt: clock - 3000, sentMono: clock - 3000, serverTime: clock + 7000 });
    await store.refresh();
    expect(store.state.offset).toBe(8500); // the old precise sample expired
    server.hooks.after = (u, packet) => ({ ...packet, serverTime: clock - 60_000 });
    clock += 1000;
    await store.refresh();
    expect(store.state.offset).toBe(-60_000); // inconsistent with the best: the newer wins
  });
});

describe('a refusal', () => {
  it("still tells the server's time", async () => {
    await loaded();
    skew = -60_000; // the device clock is set back a minute
    clock += 1000;
    server.hooks.before = () => { throw Object.assign(new Error('This time window has ended.'), { kind: 'window-ended' }); };
    await store.setTarget({ query: { ...LIVE, for: 60 } });
    expect(store.state.phase).toBe('window-ended');
    expect(store.state.offset).toBe(60_000);
  });
});

describe('supersession, while the replacement is in flight', () => {
  it('shows only the newest guess while it is pending, and the late older answer never lands', async () => {
    await loaded();
    const first = deferred(), second = deferred();
    server.hooks.before = u => (u.searchParams.get('at') === '15:00' ? first.promise : u.searchParams.get('at') === '09:30' ? second.promise : null);
    const older = store.setTarget({ query: PREVIEW });
    const newer = store.setTarget({ query: { ...PREVIEW, at: '09:30' } });
    const seen = [];
    const off = store.subscribe(s => seen.push(visible(s).query.at));
    first.resolve();
    await older; await tick();
    expect(visible(store.state).query.at).toBe('09:30');
    expect(store.state.provisional.query.at).toBe('09:30');
    second.resolve();
    await newer;
    off();
    expect(seen.every(at => at === '09:30')).toBe(true);
    expect(store.state.confirmed.query.at).toBe('09:30');
  });
});

describe('engine source: a fresh copy', async () => {
  const { createEngineSource } = await import('../src/lib/engine-source.js');
  it('refetch downloads the same version again without revalidating, as a new copy', async () => {
    const requests = [];
    const body = dataset('v1', BASE_ROOMS);
    const fetchImpl = async (url, init) => {
      requests.push(init.headers['If-None-Match'] || null);
      if (init.headers['If-None-Match']) return new Response(null, { status: 304 });
      return new Response(JSON.stringify(body), { headers: { ETag: '"v1"' } });
    };
    let t = 0;
    const source = createEngineSource({ fetchImpl, now: () => t, defer: fn => fn() });
    source.want('v1');
    await tick();
    const first = source.copy();
    source.refetch();
    await tick(); await tick();
    expect(requests).toEqual([null, null]);
    expect(source.copy()).toBe(first + 1);
    source.refetch(); // rate-limited
    await tick();
    expect(requests).toHaveLength(2);
  });
});

describe('round 2: reopening a room asks the server', () => {
  const CKB217 = { building: 'CKB', room: '217' };
  const moved = () => BASE_ROOMS.map(r => (r.building === 'CKB' && r.room === '217'
    ? { ...r, classes: [{ days: [0], start: '12:00', end: '15:00' }] } : r));

  it('a detail kept from an earlier open never shows as confirmed, and the server answer wins', async () => {
    await loaded();
    await store.setTarget({ room: CKB217 });
    expect(store.state.confirmed.detail.data.occupied_now).toBe(false);
    await store.setTarget({ room: null });
    // Another client uploads a schedule that moves the class to 12:00-15:00.
    server.data = dataset('v2', moved());
    const hold = deferred();
    server.hooks.before = u => (u.pathname === '/api/room/schedule' ? hold.promise : undefined);
    const before = server.calls.length;
    const pending = store.setTarget({ room: CKB217 });
    // Only a provisional (local) answer may show while the server is asked.
    expect(store.state.confirmed.detail).toBeNull();
    const shown = visible(store.state).detail;
    if (shown) expect(store.state.provisional?.detail).toBe(shown);
    hold.resolve();
    await pending;
    const asked = server.calls.slice(before).filter(u => u.pathname === '/api/room/schedule');
    // The room alone at the minute on screen; its new version sends a full refresh.
    expect(asked.map(u => u.searchParams.get('at'))).toEqual(['13:00', null]);
    expect(store.state.provisional).toBeNull();
    expect(store.state.phase).toBe('success');
    expect(visible(store.state).detail).toMatchObject(CKB217);
    expect(visible(store.state).detail.data.occupied_now).toBe(true);
  });

  it('also when the schedule version is unchanged, and also without a local answer', async () => {
    await loaded();
    await store.setTarget({ room: CKB217 });
    await store.setTarget({ room: null });
    server.data = dataset('v1', moved()); // same version label, different content
    engine.swap(null); // no engine copy: nothing may answer locally
    const before = server.calls.length;
    const pending = store.setTarget({ room: CKB217 });
    expect(store.state.provisional).toBeNull();
    expect(visible(store.state).detail).toBeNull();
    await pending;
    expect(server.calls.slice(before).map(u => u.pathname)).toEqual(['/api/room/schedule']);
    expect(visible(store.state).detail.data.occupied_now).toBe(true);
  });
});

describe('round 2: a guessed heatmap that fails suspends guessing', () => {
  it('a 503 heatmap is a rollback: reopening shows no guessed cells while the next request is held', async () => {
    await loaded();
    server.hooks.before = u => { if (u.pathname === '/api/heatmap') throw failWith('error', 503); };
    const first = store.setTarget({ building: 'CKB' });
    expect(store.state.provisional?.heatmap?.data).toBeTruthy(); // the guess
    await first;
    expect(store.state.confirmed.heatmap).toMatchObject({ failed: true });
    expect(store.suspended).toBe(true);
    await store.setTarget({ building: '' });
    const hold = deferred();
    server.hooks.before = u => (u.pathname === '/api/heatmap' ? hold.promise : undefined);
    const second = store.setTarget({ building: 'CKB' });
    expect(store.state.provisional).toBeNull();
    expect(visible(store.state).heatmap?.data ?? null).toBeNull();
    hold.resolve();
    await second;
    expect(store.state.confirmed.heatmap.data.total_rooms).toBe(2);
    // The reopen was a live full commit with no guess on screen: it lifts the suspension.
    expect(store.suspended).toBe(false);
  });

  it('a full commit whose heatmap fails after a guess does not lift the suspension', async () => {
    await loaded();
    server.hooks.before = u => { if (u.pathname === '/api/heatmap') throw failWith('error', 503); };
    const pending = store.setTarget({ building: 'CKB', query: PREVIEW });
    expect(store.state.provisional?.heatmap?.data).toBeTruthy();
    await pending;
    expect(store.state.confirmed.heatmap).toMatchObject({ failed: true });
    expect(store.suspended).toBe(true);
  });
});

describe('round 2: ages and "now" run on the monotonic clock', () => {
  const T1430 = Date.parse('2026-10-05T18:30:00.000Z');

  it('a device clock stepped back two minutes does not carry "now" across a class boundary', async () => {
    clock = T1430 + 20_000; // confirm at 2:30:20 PM
    await loaded();
    skew = -120_000; // the device clock is stepped back to 2:28:20
    const pending = store.setTarget({ query: { ...LIVE, for: 30 } });
    const local = store.state.provisional;
    if (local) {
      expect(local.context.at).toBe('14:30');
      expect(local.roster.find(r => r.room === '217').empty).toBe(false);
    }
    await pending;
    expect(store.state.confirmed.context.at).toBe('14:30');
    expect(store.state.confirmed.roster.find(r => r.room === '217').empty).toBe(false);
  });

  it('a negative snapshot age is stale: the server answers', async () => {
    await loaded();
    clock = NOW - 5000; // the monotonic clock reads earlier than the commit: implausible
    store.setTarget({ query: { ...LIVE, for: 30 } });
    expect(store.state.provisional).toBeNull();
    expect(store.localAllowed()).toBe(false);
  });
});

describe('round 3: reopening any panel asks the server', () => {
  const moved = () => BASE_ROOMS.map(r => (r.building === 'CKB' && r.room === '217'
    ? { ...r, classes: [{ days: [0], start: '12:00', end: '15:00' }] } : r));
  const ckb217 = s => s.roster.find(r => r.building === 'CKB' && r.room === '217');

  it('a reopened building asks for its heatmap and a new schedule replaces the stale rows', async () => {
    await loaded();
    await store.setTarget({ building: 'CKB' });
    expect(store.state.confirmed.heatmap.data).toBeTruthy();
    expect(ckb217(visible(store.state)).empty).toBe(true); // "Until 2:30"
    await store.setTarget({ building: '' });
    // Another client moves CKB 217's class to 12:00-15:00.
    server.data = dataset('v2', moved());
    const hold = deferred();
    server.hooks.before = u => (u.pathname === '/api/heatmap' ? hold.promise : undefined);
    const before = server.calls.length;
    const pending = store.setTarget({ building: 'CKB' });
    // The retained heatmap is not confirmed for the new open; only a guess may show.
    expect(store.state.confirmed.heatmap).toBeNull();
    const shown = visible(store.state).heatmap;
    if (shown) expect(store.state.provisional?.heatmap).toBe(shown);
    hold.resolve();
    await pending;
    await tick(); await tick();
    const asked = server.calls.slice(before).map(u => u.pathname);
    expect(asked).toEqual(['/api/buildings', '/api/rooms', '/api/rooms/all', '/api/schedule-info', '/api/heatmap']);
    expect(store.state.phase).toBe('success');
    expect(store.state.confirmed.version).toBe('v2');
    expect(ckb217(visible(store.state)).empty).toBe(false);
    expect(visible(store.state).heatmap).toMatchObject({ building: 'CKB', version: 'v2' });
  });

  it('also with an unchanged version and no local answer: the server heatmap replaces the kept one', async () => {
    await loaded();
    await store.setTarget({ building: 'CKB' });
    const kept = store.state.confirmed.heatmap;
    await store.setTarget({ building: '' });
    server.data = dataset('v1', moved()); // same version label, different content
    engine.swap(null);
    const before = server.calls.length;
    const pending = store.setTarget({ building: 'CKB' });
    expect(store.state.provisional).toBeNull();
    expect(visible(store.state).heatmap).toBeNull();
    await pending;
    expect(server.calls.slice(before).map(u => u.pathname)).toEqual(['/api/buildings', '/api/rooms', '/api/rooms/all', '/api/schedule-info', '/api/heatmap']);
    expect(visible(store.state).heatmap).not.toBe(kept);
    expect(same(visible(store.state).heatmap.data, kept.data)).toBe(false);
  });

  it('switching straight to another building and back asks again too', async () => {
    await loaded();
    await store.setTarget({ building: 'CKB' });
    await store.setTarget({ building: 'FMH' });
    const before = server.calls.length;
    await store.setTarget({ building: 'CKB' });
    expect(server.calls.slice(before).map(u => u.pathname)).toEqual(['/api/buildings', '/api/rooms', '/api/rooms/all', '/api/schedule-info', '/api/heatmap']);
  });
});

describe('round 3: a 404 room takes part in the coherence check', () => {
  const ADDED = [...BASE_ROOMS, { building: 'CKB', room: '999', classes: [] }];

  it('a 404 from the old schedule and rows from the new one are not committed together', async () => {
    make();
    const hold = deferred();
    let detailDone;
    const detailSeen = new Promise(resolve => { detailDone = resolve; });
    server.hooks.before = u => (u.pathname === '/api/room/schedule' ? (detailDone(), undefined) : hold.promise);
    const pending = store.setTarget({ room: { building: 'CKB', room: '999' } });
    await detailSeen; await tick();
    server.data = dataset('v2', ADDED); // the upload lands between the requests
    server.hooks.before = null; // the retry is not held
    hold.resolve();
    await pending;
    await tick(); await tick();
    const { confirmed, phase } = store.state;
    expect(phase).toBe('success');
    expect(confirmed.version).toBe('v2');
    expect(confirmed.roster.some(r => r.room === '999')).toBe(true);
    // The sheet agrees with the list: the room is in this schedule.
    expect(confirmed.detail).toMatchObject({ building: 'CKB', room: '999' });
    expect(confirmed.detail.data).not.toBeNull();
  });

  it('a 404 from the same schedule is an answer: "not in this schedule"', async () => {
    await loaded();
    await store.setTarget({ room: { building: 'CKB', room: '999' } });
    expect(store.state.phase).toBe('success');
    expect(store.state.confirmed.detail).toMatchObject({ building: 'CKB', room: '999', data: null });
    expect(store.suspended).toBe(false);
  });
});

describe('round 3: reliability.request keeps a 404\'s headers', () => {
  it('a 404 error carries the schedule version and query context it was answered from', async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ error: 'Room not found in the active schedule' }), {
      status: 404, headers: { 'Content-Type': 'application/json', 'X-Schedule-Version': 'v7', 'X-Server-Time': String(NOW),
        'X-Query-Day': 'Monday', 'X-Query-Time': '13:00', 'X-Query-Timezone': 'America/New_York', 'X-Query-Preview': '0' },
    });
    const error = await R.request('/api/room/schedule?building=CKB&room=999', { fetchImpl }).catch(e => e);
    expect(error.status).toBe(404);
    expect(error.packet).toMatchObject({ version: 'v7', cache: 'network', serverTime: NOW,
      context: { day: 'Monday', at: '13:00', timezone: 'America/New_York', preview: false } });
  });
});

describe('round 4: opening a panel asks the server for current availability', () => {
  const T1430 = Date.parse('2026-10-05T18:30:00.000Z'); // CKB 217's class starts at 14:30 Eastern
  const ckb = s => s.roster.filter(r => r.building === 'CKB');
  const FMH_ONLY = () => dataset('v2', BASE_ROOMS.filter(r => r.building === 'FMH'));

  it('a reopened building removed by an upload: the versioned heatmap 404 is checked with the rows, and CKB is gone', async () => {
    await loaded();
    await store.setTarget({ building: 'CKB' });
    expect(ckb(store.state.confirmed)).toHaveLength(2);
    await store.setTarget({ building: '' });
    server.data = FMH_ONLY(); // a replacement schedule with only FMH, before the periodic refresh
    await store.setTarget({ building: 'CKB' });
    await tick(); await tick();
    const { confirmed, provisional, phase } = store.state;
    expect(provisional).toBeNull();
    expect(phase).toBe('success');
    expect(confirmed.version).toBe('v2');
    expect(ckb(confirmed)).toEqual([]); // no "2 free", no "Until 2:30"
    expect(confirmed.buildings.map(b => b.building)).toEqual(['FMH']);
    // The 404 is an answer ("not in this schedule"), not a failure to ask again.
    expect(confirmed.heatmap).toEqual({ building: 'CKB', version: 'v2', data: null });
  });

  it('a heatmap 404 from the new schedule is never committed beside rows from the old one', async () => {
    await loaded();
    const hold = deferred();
    server.hooks.before = u => (u.pathname === '/api/heatmap' ? hold.promise : undefined);
    const pending = store.setTarget({ building: 'CKB' });
    await tick(); await tick(); // the rows are answered from v1
    server.data = FMH_ONLY(); // the upload lands; the heatmap is answered from it: a 404 carrying v2
    server.hooks.before = null;
    hold.resolve();
    await pending;
    await tick(); await tick();
    const { confirmed, phase } = store.state;
    expect(server.calls.filter(u => u.pathname === '/api/heatmap')).toHaveLength(2); // one coherence retry
    expect(phase).toBe('success');
    expect(confirmed.version).toBe('v2');
    expect(ckb(confirmed)).toEqual([]);
    expect(confirmed.heatmap).toEqual({ building: 'CKB', version: 'v2', data: null });
  });

  it('a building opened just after a class starts shows the live minute, not the loaded one', async () => {
    clock = T1430 - 60_000; // load at 2:29 PM
    await loaded();
    expect(ckb(store.state.confirmed).find(r => r.room === '217').empty).toBe(true);
    clock = T1430 + 20_000; // open CKB at 2:30:20, while the snapshot is still fresh
    const before = server.calls.length;
    const pending = store.setTarget({ building: 'CKB' });
    const guess = store.state.provisional;
    if (guess) expect(guess.roster.find(r => r.room === '217').empty).toBe(false);
    await pending;
    expect(server.calls.slice(before).map(u => u.pathname)).toEqual(
      ['/api/buildings', '/api/rooms', '/api/rooms/all', '/api/schedule-info', '/api/heatmap']);
    const { confirmed } = store.state;
    expect(confirmed.context.at).toBe('14:30');
    expect(confirmed.heatmap.data.total_rooms).toBe(2);
    expect(ckb(visible(store.state)).find(r => r.room === '217').empty).toBe(false); // not "Until 2:30"
  });

  it('a room opened just after its class starts answers at the minute on screen, so the sheet matches the rows', async () => {
    clock = T1430 - 60_000;
    await loaded();
    clock = T1430 + 20_000; // the snapshot (2:29) is 80 s old: it still vouches for its minute
    await store.setTarget({ room: { building: 'CKB', room: '217' } });
    const { confirmed } = store.state;
    expect(confirmed.context.at).toBe('14:29');
    expect(confirmed.detail.data.now_min).toBe(14 * 60 + 29);
    expect(confirmed.detail.data.occupied_now).toBe(false);
    expect(ckb(confirmed).find(r => r.room === '217').empty).toBe(true);
  });

  it('a room opened on a snapshot too old to vouch for its minute is a full live refresh: busy, rows to match', async () => {
    clock = T1430 - 60_000;
    await loaded();
    clock = T1430 + 40_000; // 100 s: past FRESH_MS
    const before = server.calls.length;
    await store.setTarget({ room: { building: 'CKB', room: '217' } });
    expect(server.calls.slice(before)).toHaveLength(5);
    const { confirmed } = store.state;
    expect(confirmed.context.at).toBe('14:30');
    expect(confirmed.detail.data.occupied_now).toBe(true);
    expect(ckb(confirmed).find(r => r.room === '217').empty).toBe(false);
  });

  it('a previewed building open asks at the minute on screen', async () => {
    await loaded();
    await store.setTarget({ query: PREVIEW });
    const before = server.calls.length;
    await store.setTarget({ building: 'CKB' });
    const asked = server.calls.slice(before).filter(u => u.pathname !== '/api/schedule-info' && u.pathname !== '/api/heatmap');
    expect(asked).toHaveLength(3);
    for (const u of asked) expect([u.searchParams.get('day'), u.searchParams.get('at')]).toEqual(['Monday', '15:00']);
  });

  it('an HTTP error keeps its version for the coherence check: a roster 500 from a new schedule is retried', async () => {
    await loaded();
    let failed = false;
    server.hooks.before = u => {
      if (u.pathname === '/api/rooms/all' && !failed) {
        failed = true;
        throw Object.assign(new Error('outage'), { kind: 'error', status: 500,
          packet: { version: 'v2', cache: 'network', context: null } });
      }
      return undefined;
    };
    await store.setTarget({ building: 'CKB' });
    expect(server.calls.filter(u => u.pathname === '/api/rooms/all')).toHaveLength(3); // load, open, retry
    expect(store.state.phase).toBe('success');
  });

  it('an HTTP error of the batch\'s own version is still an error', async () => {
    await loaded();
    server.hooks.before = u => {
      if (u.pathname === '/api/rooms/all') {
        throw Object.assign(new Error('outage'), { kind: 'error', status: 500,
          packet: { version: 'v1', cache: 'network', context: null } });
      }
      return undefined;
    };
    await store.setTarget({ building: 'CKB' });
    expect(server.calls.filter(u => u.pathname === '/api/rooms/all')).toHaveLength(2); // no retry
    expect(store.state.phase).toBe('error');
  });
});

describe('round 5: a room open is one request; contradictions roll back at once; the heatmap is optional', () => {
  const MOVED = version => dataset(version, BASE_ROOMS.map(r => (r.room === '217'
    ? { ...r, classes: [{ days: [0], start: '12:00', end: '14:30' }] } : r)));
  const ckb217 = s => s.roster.find(r => r.building === 'CKB' && r.room === '217');
  const rosterHeld = () => {
    const hold = deferred();
    server.hooks.before = u => (u.pathname === '/api/rooms/all' ? hold.promise : undefined);
    return hold;
  };

  it('finding 1: an upload contradicts the guess; the sheet shows Loading at once, not "Free until 2:30"', async () => {
    await loaded();
    server.data = MOVED('v2'); // the class now runs 12:00-2:30: busy at 1:00
    const hold = rosterHeld(); // /api/rooms/all delayed
    const pending = store.setTarget({ room: ROOM });
    expect(visible(store.state).detail.data.occupied_now).toBe(false); // the guess: "Free until 2:30"
    await tick(); await tick(); await tick();
    // The room answer (another version) is in; the refresh's roster is still held.
    expect(store.state.provisional).toBeNull();
    expect(visible(store.state).detail).toBeNull(); // Loading…
    expect(store.state.busy).toBe(true);
    hold.resolve();
    await pending;
    await tick(); await tick();
    expect(store.state.phase).toBe('success');
    expect(visible(store.state).detail.data.occupied_now).toBe(true);
    expect(ckb217(visible(store.state)).empty).toBe(false);
    expect(store.suspended).toBe(true); // the refresh the contradiction started does not lift it
  });

  it('finding 1, same version: the contradicting room answer replaces the guess at once, with no roster wait', async () => {
    await loaded();
    server.data = MOVED('v1');
    const before = server.calls.length;
    await store.setTarget({ room: ROOM });
    expect(server.calls.slice(before).map(u => u.pathname)).toEqual(['/api/room/schedule']);
    expect(store.state.provisional).toBeNull();
    expect(visible(store.state).detail.data.occupied_now).toBe(true);
    expect(store.suspended).toBe(true);
    expect(engine.refetches).toBe(1); // invariant 4
  });

  it('a contradiction in a full batch rolls the whole guess back before the batch finishes', async () => {
    await loaded();
    server.data = MOVED('v1');
    const hold = rosterHeld();
    const pending = store.setTarget({ building: 'CKB' });
    expect(store.state.provisional?.heatmap?.data).toBeTruthy();
    expect(ckb217(visible(store.state)).empty).toBe(true);
    await tick(); await tick(); await tick();
    expect(store.state.provisional).toBeNull(); // /api/rooms disagreed; the roster is still held
    expect(visible(store.state).heatmap).toBeNull(); // Loading the week…
    hold.resolve();
    await pending;
    expect(store.state.phase).toBe('success');
    expect(ckb217(store.state.confirmed).empty).toBe(false);
    expect(store.suspended).toBe(true);
  });

  it('finding 2: a roster 503 of the same version does not break a room open', async () => {
    await loaded();
    server.hooks.before = u => {
      if (u.pathname === '/api/rooms/all') throw Object.assign(failWith('error', 503), { packet: { version: 'v1', cache: 'network', context: null } });
      return undefined;
    };
    const before = server.calls.length;
    await store.setTarget({ room: ROOM });
    expect(server.calls.slice(before).map(u => u.pathname)).toEqual(['/api/room/schedule']);
    expect(store.state.phase).toBe('success');
    expect(store.state.error).toBe('');
    expect(visible(store.state).detail.data.room).toBe('217');
  });

  it('opens a room with one request even if the open building has no weekly schedule', async () => {
    await loaded();
    server.hooks.before = u => { if (u.pathname === '/api/heatmap') throw failWith('error', 503); };
    await store.setTarget({ building: 'CKB' });
    const { heatmap } = store.state.confirmed;
    expect(heatmap.failed).toBe(true);
    const before = server.calls.length;
    await store.setTarget({ room: ROOM });
    expect(server.calls.slice(before).map(u => u.pathname)).toEqual(['/api/room/schedule']);
    expect(store.state.confirmed.heatmap).toBe(heatmap);
  });

  it('pins the displayed minute even when the preview specifies only a day', async () => {
    await loaded();
    await store.setTarget({ query: { ...LIVE, day: 'Monday' } });
    clock += 60_000;
    const before = server.calls.length;
    await store.setTarget({ room: ROOM });
    const asked = server.calls.slice(before);
    expect(asked.map(u => u.pathname)).toEqual(['/api/room/schedule']);
    expect(asked[0].searchParams.get('at')).toBe('13:00');
    expect(store.state.confirmed.detail.data.now_min).toBe(780);
  });

  it('a pinned response with the wrong context rolls back the guess and distrusts its engine copy', async () => {
    await loaded();
    server.hooks.after = (u, packet) => (u.pathname === '/api/room/schedule' && u.searchParams.has('at')
      ? { ...packet, context: { ...packet.context, at: '13:01' } } : packet);
    const hold = rosterHeld();
    const pending = store.setTarget({ room: ROOM });
    expect(store.state.provisional?.detail).toBeTruthy();
    try {
      await tick();
      expect(store.state.provisional).toBeNull();
      expect(visible(store.state).detail).toBeNull();
      expect(engine.refetches).toBe(1);
    } finally {
      hold.resolve();
      await pending;
    }
    expect(store.state.phase).toBe('success');
    expect(store.suspended).toBe(true);
  });

  it('a room open whose own request fails falls back to a full refresh; if that fails, Schedule unavailable', async () => {
    await loaded();
    server.hooks.before = u => { if (u.pathname === '/api/room/schedule') throw failWith('error', 503); };
    const before = server.calls.length;
    await store.setTarget({ room: ROOM });
    await tick();
    expect(server.calls.slice(before).map(u => u.pathname)).toEqual(
      ['/api/room/schedule', '/api/buildings', '/api/rooms', '/api/rooms/all', '/api/schedule-info', '/api/room/schedule']);
    expect(store.state.phase).toBe('error');
    expect(visible(store.state).detail).toBeNull();
  });

  it('finding 3: a heatmap stuck on the old version does not hold back fresh availability', async () => {
    await loaded();
    const old = Engine.answer(Engine.build(server.data), '/api/heatmap', new URLSearchParams({ building: 'CKB' }), server.clock()).data;
    server.data = MOVED('v2');
    server.hooks.after = (u, packet) => (u.pathname === '/api/heatmap' ? { ...packet, version: 'v1', data: old } : packet);
    await store.setTarget({ building: 'CKB' });
    await tick(); await tick();
    const { confirmed, phase } = store.state;
    expect(server.calls.filter(u => u.pathname === '/api/heatmap')).toHaveLength(2); // retried once
    expect(phase).toBe('success');
    expect(confirmed.version).toBe('v2');
    expect(ckb217(confirmed).empty).toBe(false); // "In use", not "Until 2:30"
    expect(confirmed.heatmap).toMatchObject({ building: 'CKB', data: null, failed: true });
  });

  it('finding 4: a malformed heatmap of the right version is only unavailable', async () => {
    await loaded();
    server.hooks.after = (u, packet) => (u.pathname === '/api/heatmap' ? { ...packet, data: { error: 'boom' } } : packet);
    await store.setTarget({ building: 'CKB' });
    expect(store.state.phase).toBe('success');
    expect(store.state.confirmed.heatmap).toMatchObject({ building: 'CKB', data: null, failed: true });
  });
});
