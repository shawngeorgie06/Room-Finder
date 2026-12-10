/*
 * The screen's data, in two layers.
 *
 *   confirmed    the last server-backed snapshot: rooms, roster, buildings,
 *                schedule info, the open room's detail, the open building's
 *                heatmap, the query and its context, the schedule version and
 *                whether it was an offline replay.
 *   provisional  at most one local answer (from engine.js) for the current
 *                interaction, covering every panel that interaction touches.
 *
 * Everything renders from `provisional ?? confirmed` (see visible()).
 *
 * Rules, each enforced in exactly one place below:
 *  - Every request takes a generation ticket; only the latest may commit.
 *  - Starting any request drops the previous provisional layer (supersession).
 *  - Failure, rejection, a schedule-version mismatch or an `offline` event
 *    drops the provisional layer in the same state update as the error.
 *  - Agreement (canonical JSON, sorted keys) promotes the local panels to
 *    confirmed keeping their object identity, so nothing re-renders.
 *    Disagreement takes the server's panels.
 *  - A local answer is allowed only when localAllowed() says so.
 *  - Engine errors (a 4xx-shaped answer such as an ended window) never become
 *    a local answer: when unsure, the server decides.
 */
import { R, Engine, DAYS } from './shared.js';
import { toMinutes } from './time.js';

export const FRESH_MS = 90_000;
export const TERMINAL = new Set(['invalid', 'window-ended']);
const HEALTHY = new Set(['success', 'empty']);
const PANELS = ['buildings', 'rooms', 'roster', 'info', 'detail', 'heatmap'];

/** JSON with object keys sorted at every level: equal data, equal text. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter(k => value[k] !== undefined)
      .map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}
export const same = (a, b) => canonical(a) === canonical(b);
export const queryKey = query => R.queryParams(query, true).toString();
const roomMatches = (a, b) => !!a && !!b && a.building === b.building && a.room === b.room;

/** What the screen shows. */
export function visible(state) {
  return state.provisional ?? state.confirmed;
}

function failure(kind, message) {
  return Object.assign(new Error(message), { kind });
}

/**
 * deps:
 *   request(url, {signal})  reliability.request or a test double
 *   engine                  {index(), version(), want(version)}
 *   now()                   client clock in ms
 *   online()                navigator.onLine !== false
 */
export function createStore({ request, engine, now = () => Date.now(), online = () => true, query }) {
  const gen = R.createGeneration();
  const listeners = new Set();
  let blockedVersion = null; // engine copy the server has contradicted
  let state = Object.freeze({
    target: { query, room: null, building: '' },
    confirmed: null,
    provisional: null,
    phase: 'loading',
    error: '',
    busy: false,
    offset: null,
    offline: false,
    requested: 0,
  });

  function set(patch) {
    state = Object.freeze({ ...state, ...patch });
    for (const fn of listeners) fn(state);
  }

  function noteClock(packets) {
    const live = packets.filter(p => p && p.serverTime && p.receivedAt);
    if (!live.length) return state.offset;
    const latest = live.reduce((a, b) => (b.receivedAt > a.receivedAt ? b : a));
    return latest.serverTime - latest.receivedAt;
  }

  // ── The local-answer gate ──────────────────────────────────────────────
  function localAllowed() {
    const c = state.confirmed;
    const version = engine.version();
    return !!c && !c.offline && c.verified && now() - c.acceptedAt < FRESH_MS
      && !!engine.index() && !!version && version === c.version && version !== blockedVersion
      && state.offset !== null && online() && !state.offline;
  }

  function serverClock() {
    const t = R.campusTime(new Date(now() + state.offset));
    return { weekday: DAYS.indexOf(t.day), nowMin: toMinutes(t.at) };
  }

  function ask(path, params, clock) {
    return Engine.answer(engine.index(), path, params, clock);
  }

  // A 404 from the engine is an answer ("not in this schedule"); other
  // problems are not answered locally at all.
  function orMissing(fn) {
    try { return fn(); }
    catch (error) { if (error.status === 404) return null; throw error; }
  }

  function detailParams(base, room) {
    const params = new URLSearchParams(base);
    params.set('building', room.building);
    params.set('room', room.room);
    return params;
  }

  function pinnedParams(c) {
    const params = R.queryParams(c.query);
    params.set('day', c.context.day);
    params.set('at', c.context.at);
    return params;
  }

  function localFull(c, target) {
    const clock = serverClock(), version = engine.version();
    const params = R.queryParams(target.query), filtered = R.queryParams(target.query, true);
    const buildings = ask('/api/buildings', params, clock);
    const rooms = ask('/api/rooms', filtered, clock);
    const roster = ask('/api/rooms/all', params, clock);
    return {
      query: target.query, version, context: buildings.context, fetchedAt: c.fetchedAt,
      offline: false, verified: true, acceptedAt: c.acceptedAt, local: true,
      buildings: buildings.data, rooms: rooms.data, roster: roster.data, info: c.info,
      detail: target.room ? { ...target.room,
        data: orMissing(() => ask('/api/room/schedule', detailParams(params, target.room), clock).data) } : null,
      heatmap: target.building ? { building: target.building, version,
        data: orMissing(() => ask('/api/heatmap', new URLSearchParams({ building: target.building }), clock).data) } : null,
    };
  }

  function localPartial(c, target, needDetail, needHeat) {
    const clock = serverClock();
    return {
      ...c, local: true,
      detail: needDetail ? { ...target.room,
        data: orMissing(() => ask('/api/room/schedule', detailParams(pinnedParams(c), target.room), clock).data) } : c.detail,
      heatmap: needHeat ? { building: target.building, version: c.version,
        data: orMissing(() => ask('/api/heatmap', new URLSearchParams({ building: target.building }), clock).data) } : c.heatmap,
    };
  }

  // Keep the object identity of any panel whose data the server agrees with.
  function share(server, ...candidates) {
    const out = { ...server };
    for (const key of PANELS) {
      const match = candidates.find(c => c && c[key] !== undefined && same(c[key], server[key]));
      if (match) out[key] = match[key];
    }
    return out;
  }

  function settle(ticket, error) {
    if (!gen.current(ticket) || error.kind === 'cancelled') return;
    const kind = error.kind || (online() ? 'error' : 'offline');
    set({ provisional: null, busy: false, phase: kind,
      error: error.message || 'Could not load the schedule. Please retry.' });
  }

  async function confirmFull(ticket, target, retried) {
    const q = target.query;
    const params = R.queryParams(q), filtered = R.queryParams(q, true);
    const get = (path, qs) => request(path + (qs.toString() ? `?${qs}` : ''), { signal: ticket.signal });
    const [buildings, rooms, roster, info, detail, heatmap] = await Promise.all([
      get('/api/buildings', params), get('/api/rooms', filtered), get('/api/rooms/all', params),
      get('/api/schedule-info', new URLSearchParams()),
      target.room ? get('/api/room/schedule', detailParams(params, target.room))
        .catch(error => { if (error.status === 404) return null; throw error; }) : null,
      // The heatmap is optional: its failure never discards the availability answer.
      target.building ? get('/api/heatmap', new URLSearchParams({ building: target.building }))
        .catch(error => { if (error.kind === 'cancelled') throw error; return null; }) : null,
    ]);
    if (![buildings.data, rooms.data, roster.data].every(Array.isArray) || !info.data || typeof info.data !== 'object'
        || (detail && !Array.isArray(detail.data?.classes))) {
      throw failure('error', 'The server sent an unexpected answer. Please retry.');
    }
    let meta;
    try {
      meta = R.snapshotMetadata([buildings, rooms, roster, ...(detail ? [detail] : [])]);
      const infoVersion = info.version || info.data.schedule_version;
      if (infoVersion && meta.version && infoVersion !== meta.version) {
        throw failure('inconsistent', 'The schedule changed during the update. Retry for a consistent answer.');
      }
    } catch (error) {
      if (error.kind === 'inconsistent' && !retried && gen.current(ticket)) return run({ force: true, retried: true });
      throw error;
    }
    if (meta.offline && (!meta.verified || roster.data.some(r => typeof r.matches_requested_window !== 'boolean'))) {
      throw failure('offline', 'The saved copy uses an older format. Reconnect and retry to check availability.');
    }
    const server = {
      query: q, version: meta.version, context: meta.context, fetchedAt: meta.fetchedAt,
      offline: meta.offline, verified: meta.verified, acceptedAt: now(), local: false,
      buildings: buildings.data, rooms: rooms.data, roster: roster.data, info: info.data,
      detail: target.room ? { ...target.room, data: detail ? detail.data : null } : null,
      heatmap: target.building ? { building: target.building, version: meta.version,
        data: heatmap && (!meta.version || heatmap.version === meta.version) ? heatmap.data : null } : null,
    };
    const offset = noteClock([buildings, rooms, roster, info, detail, heatmap]);
    gen.commit(ticket, () => {
      const confirmed = share(server, state.provisional, state.confirmed);
      if (server.version === blockedVersion) blockedVersion = null;
      set({ confirmed, provisional: null, busy: false, offset, error: '',
        phase: server.offline ? 'offline' : !server.verified ? 'unverified' : server.roster.length ? 'success' : 'empty' });
      if (!server.offline && server.verified) engine.want(server.version);
    });
  }

  async function confirmPartial(ticket, c, target, needDetail, needHeat) {
    const get = (path, qs) => request(`${path}?${qs}`, { signal: ticket.signal });
    const pinned = pinnedParams(c);
    const [detail, heatmap] = await Promise.all([
      needDetail ? get('/api/room/schedule', detailParams(pinned, target.room))
        .catch(error => { if (error.status === 404) return { missing: true }; throw error; }) : null,
      // The heatmap is optional: failing to get it marks only it unavailable.
      needHeat ? get('/api/heatmap', new URLSearchParams({ building: target.building }))
        .catch(error => { if (error.kind === 'cancelled') throw error; return { failed: true }; }) : null,
    ]);
    const mismatch = () => {
      // The server's schedule is not the one on screen: neither the local
      // answer nor the engine copy behind it may stand.
      blockedVersion = engine.version();
      if (!gen.current(ticket)) return undefined;
      set({ provisional: null });
      return run({ force: true });
    };
    if (detail) {
      // A 404 carries no version we can read; let a full refresh decide.
      if (detail.missing || detail.cache === 'offline') return mismatch();
      const meta = R.snapshotMetadata([detail]);
      if (!meta.verified || meta.version !== c.version || meta.context.day !== c.context.day
          || meta.context.at !== c.context.at || !Array.isArray(detail.data?.classes)) return mismatch();
    }
    if (heatmap && !heatmap.failed && (heatmap.cache === 'offline' || heatmap.version !== c.version)) return mismatch();
    const offset = noteClock([detail, heatmap]);
    gen.commit(ticket, () => {
      const server = {
        ...c,
        detail: needDetail ? { ...target.room, data: detail.data } : c.detail,
        heatmap: needHeat ? { building: target.building, version: c.version, data: heatmap.failed ? null : heatmap.data } : c.heatmap,
      };
      set({ confirmed: share(server, state.provisional, c), provisional: null, busy: false, offset });
    });
  }

  function run({ force = false, retried = false } = {}) {
    const target = state.target;
    const ticket = gen.begin(canonical([queryKey(target.query), target.room, target.building]));
    const requested = state.requested + 1;
    const invalid = R.validateQuery(target.query, '00:00');
    if (invalid) {
      const ended = target.query.until && !target.query.at && invalid.includes('after');
      set({ provisional: null, busy: false, requested, phase: ended ? 'window-ended' : 'invalid',
        error: ended ? 'This time window has ended. Pick a later end time or clear it.' : invalid });
      return Promise.resolve();
    }
    const c = state.confirmed;
    const fresh = !!c && !c.offline && c.verified && now() - c.acceptedAt < FRESH_MS;
    const partial = !force && fresh && HEALTHY.has(state.phase) && queryKey(c.query) === queryKey(target.query);
    const needDetail = !!target.room && !roomMatches(c?.detail, target.room);
    const needHeat = !!target.building && !(c?.heatmap && c.heatmap.building === target.building && c.heatmap.version === c.version);
    if (partial && !needDetail && !needHeat) {
      set({ provisional: null, busy: false, requested });
      return Promise.resolve();
    }
    let provisional = null;
    if (localAllowed()) {
      try { provisional = partial ? localPartial(c, target, needDetail, needHeat) : localFull(c, target); }
      catch { provisional = null; }
    }
    set(partial
      ? { provisional, busy: true, requested }
      : { provisional, busy: true, requested, phase: c ? 'refreshing' : 'loading', error: '' });
    const work = partial ? confirmPartial(ticket, c, target, needDetail, needHeat) : confirmFull(ticket, target, retried);
    return work.catch(error => settle(ticket, error));
  }

  return {
    get state() { return state; },
    subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
    /** Change what the screen is about; only the fields given change. */
    setTarget(patch, options) {
      set({ target: { ...state.target, ...patch } });
      return run(options);
    },
    refresh() { return run({ force: true }); },
    goOffline() {
      set({ offline: true, provisional: null, phase: TERMINAL.has(state.phase) ? state.phase : 'offline' });
    },
    goOnline() {
      set({ offline: false });
      return TERMINAL.has(state.phase) ? Promise.resolve() : run({ force: true });
    },
    localAllowed,
  };
}
