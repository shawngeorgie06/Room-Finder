import { Engine } from '../src/lib/shared.js';

export const NOW = Date.parse('2026-10-05T17:00:20.000Z'); // Monday 13:00:20 Eastern, clear of a minute boundary
const hm = text => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));

/** A /api/schedule-data payload from a compact room list. */
export function dataset(version, rooms) {
  const strings = [];
  const intern = s => { const i = strings.indexOf(s); return i >= 0 ? i : strings.push(s) - 1; };
  const codes = [...new Set(rooms.map(r => r.building))].sort();
  return {
    format: 1, version, strings, building_codes: codes,
    buildings: codes.map(code => ({ name: `${code} Hall`, coordinates: null, source: null, verified_at: null })),
    rooms: [...rooms].sort((a, b) => (a.building + a.room).localeCompare(b.building + b.room)).map(r => [
      r.building, r.room, r.capacity ?? 30, { floor: null },
      (r.classes || []).map(c => [c.days.reduce((m, d) => m | (1 << d), 0), hm(c.start), hm(c.end),
        intern(c.course || 'TEST 101'), intern(c.title || 'Title'), intern(c.instructor || 'Teacher')]),
    ]),
    info: {},
  };
}

export const BASE_ROOMS = [
  { building: 'CKB', room: '217', classes: [{ days: [0], start: '14:30', end: '15:30' }] },
  { building: 'CAB', room: '2020', classes: [{ days: [0], start: '09:00', end: '10:00' }] },
  { building: 'FMH', room: '101', classes: [{ days: [0], start: '12:30', end: '14:00' }] },
  { building: 'CKB', room: 'G-08', classes: [{ days: [0], start: '16:00', end: '17:00' }] },
];

export function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const cancelled = () => Object.assign(new Error('Request superseded.'), { kind: 'cancelled' });

/**
 * A fake server answering exactly like Flask would (engine parity is tested in
 * Python), with hooks to hold, fail or rewrite individual responses.
 * hooks.before(url) may return a promise to await, or throw.
 * hooks.after(url, packet) may return a replacement packet.
 */
export function fakeServer(initial, { now = () => NOW, mono = now, serverNow = () => NOW } = {}) {
  const server = { data: initial, calls: [], hooks: {}, fixedServerNow: null };
  const sNow = () => server.fixedServerNow ?? serverNow();
  server.clock = () => {
    const d = new Date(sNow());
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
    const get = t => parts.find(p => p.type === t).value;
    return { weekday: Engine.DAY_NAMES.indexOf(get('weekday')), nowMin: Number(get('hour')) * 60 + Number(get('minute')) };
  };
  server.request = async (url, { signal } = {}) => {
    const u = new URL(url, 'http://test');
    server.calls.push(u);
    if (signal?.aborted) throw cancelled();
    if (server.hooks.before) {
      const wait = server.hooks.before(u);
      if (wait) {
        await Promise.race([wait, new Promise((_, reject) => signal?.addEventListener('abort', () => reject(cancelled()), { once: true }))]);
      }
    }
    if (signal?.aborted) throw cancelled();
    const data = server.data;
    const base = { cache: 'network', fetchedAt: new Date(now()).toISOString(), serverTime: sNow(), sentAt: now(), receivedAt: now(), sentMono: mono(), receivedMono: mono(), version: data.version, filename: '' };
    let packet;
    if (u.pathname === '/api/schedule-info') {
      packet = { ...base, data: { schedule_version: data.version, semester: 'Fall 2026', status: 'current', has_classes_today: true }, context: null };
    } else {
      try {
        const answer = Engine.answer(Engine.build(data), u.pathname, u.searchParams, server.clock());
        packet = { ...base, data: answer.data, context: answer.context };
      } catch (error) {
        if (!error.status) throw error;
        const code = error.problem?.error_code;
        // Like reliability.request: an HTTP error carries its headers' facts.
        let context = null;
        const when = new URLSearchParams([...u.searchParams].filter(([k]) => ['day', 'at', 'for', 'until'].includes(k)));
        try { context = Engine.answer(Engine.build(data), '/api/buildings', when, server.clock()).context; } catch { /* none */ }
        throw Object.assign(new Error(error.problem?.error || 'bad'), {
          status: error.status,
          kind: code === 'window_ended' ? 'window-ended' : code ? 'invalid' : 'validation',
          packet: { ...base, context },
        });
      }
    }
    return server.hooks.after?.(u, packet) ?? packet;
  };
  return server;
}

export function engineFor(data) {
  let index = data ? Engine.build(data) : null;
  let version = data ? data.version : null;
  let copy = data ? 1 : 0;
  return {
    wanted: [],
    refetches: 0,
    index: () => index,
    version: () => version,
    copy: () => copy,
    want(v) { this.wanted.push(v); },
    refetch() { this.refetches += 1; },
    swap(next) { index = next ? Engine.build(next) : null; version = next ? next.version : null; copy += 1; },
  };
}

export const tick = () => new Promise(resolve => setTimeout(resolve, 0));
