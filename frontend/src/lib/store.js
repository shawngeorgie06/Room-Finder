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
 * Invariants, each enforced in exactly one place below:
 *  1. Only a direct user interaction (setTarget) may answer locally. Every
 *     refresh, Retry, reconnect, coherence retry and follow-up is network-only:
 *     run() answers locally only when called with `interactive`.
 *  2. Every request takes a generation ticket; only the latest may commit.
 *     Starting a request, and going offline, cancel the one before it, so no
 *     late answer (success or failure) can change the screen afterwards.
 *  3. The provisional layer leaves the screen only through set(). Leaving
 *     without the server's agreement (failure, rejection, supersession by a
 *     network-only request, a version mismatch, disagreement or `offline`)
 *     suspends local answers until the next live, verified full commit that
 *     did not itself contradict a guess.
 *  4. When the server contradicts a guess, the engine copy that made it is
 *     distrusted: local answers wait for a different copy (a newer version, or
 *     a fresh download of the same one).
 *  5. The server clock is the best sample seen (smallest round trip), replaced
 *     as it ages or if a new sample contradicts it. It is carried forward on
 *     the monotonic clock (performance.now()), never the device's wall clock,
 *     which can be stepped: server now = sample + (mono now - sample mono).
 *     Every age (of the sample, of the confirmed snapshot) is monotonic too,
 *     and a negative or implausible age counts as stale. Its uncertainty is
 *     half the round trip plus a margin plus drift; when the interval around
 *     "now" (stretched by one round trip) spans a minute boundary that the
 *     query depends on, the server answers instead.
 *  6. Agreement (canonical JSON, sorted keys) promotes the local panels to
 *     confirmed keeping their object identity, so nothing re-renders.
 *     Disagreement takes the server's panels.
 *  7. A panel the server could not give (a failed heatmap) is stored as
 *     failed, never as an answer, so asking again re-requests it.
 *  8. Engine errors (a 4xx-shaped answer such as an ended window) never become
 *     a local answer: when unsure, the server decides.
 *  9. Opening any panel (a room's detail, a building's heatmap: every entry in
 *     OPENERS) asks the server for the screen's current availability, like a
 *     refresh: one full batch (buildings, rooms, roster, info and the open
 *     panels) at the live minute, or at the previewed minute. A panel never
 *     re-checks only itself against the snapshot on screen: a weekly heatmap
 *     or a pinned room confirms neither the live minute nor the rows the
 *     panel shows. Panel data kept from an earlier open is never shown as
 *     confirmed for the new one; only a local answer may show meanwhile
 *     (invariant 1).
 * 10. Every packet of a batch takes part in its coherence check, an HTTP error
 *     included: an error carries the version (and context) it was answered
 *     from, which is compared before the error is read. A 404 room or heatmap
 *     of the batch's version is an answer ("not in this schedule"); any other
 *     error of that version is a failure; an error of another version is an
 *     incoherent batch, retried once.
 *
 * A guessed panel the server then failed to give (a failed heatmap) left the
 * screen without agreement: invariant 3 applies, though not invariant 4.
 */
import { R, Engine, DAYS } from './shared.js';
import { toMinutes } from './time.js';

export const FRESH_MS = 90_000;
export const CLOCK_MARGIN_MS = 500;
export const CLOCK_MAX_AGE_MS = 10 * 60_000;
const CLOCK_DRIFT = 1e-3; // ms of doubt per ms since the sample
export const TERMINAL = new Set(['invalid', 'window-ended']);
const HEALTHY = new Set(['success', 'empty']);
const PANELS = ['buildings', 'rooms', 'roster', 'info', 'detail', 'heatmap'];
const ANSWERED = ['buildings', 'rooms', 'roster', 'detail', 'heatmap', 'context', 'version'];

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
/**
 * Invariant 9: each panel, the target field that opens it, and when a change
 * of that field is an opening. Opening drops the panel's retained data.
 */
const OPENERS = [
  { field: 'room', panel: 'detail', opens: (was, next) => !!next && !roomMatches(was, next) },
  { field: 'building', panel: 'heatmap', opens: (was, next) => !!next && was !== next },
];
const heatReady = (c, building) => !!c?.heatmap && c.heatmap.building === building && c.heatmap.version === c.version && !c.heatmap.failed;

/** What the screen shows. */
export function visible(state) {
  return state.provisional ?? state.confirmed;
}

function failure(kind, message) {
  return Object.assign(new Error(message), { kind });
}

/**
 * Clock sample from one live packet: the server's time at the monotonic
 * midpoint of the exchange, ± half its round trip.
 */
export function clockSample(packet) {
  if (!packet || !packet.serverTime || !Number.isFinite(packet.sentMono) || !Number.isFinite(packet.receivedMono)
      || packet.receivedMono < packet.sentMono) return null;
  return { server: packet.serverTime, at: (packet.sentMono + packet.receivedMono) / 2, rtt: packet.receivedMono - packet.sentMono };
}
export function clockUncertainty(sample, t) {
  return sample.rtt / 2 + CLOCK_MARGIN_MS + CLOCK_DRIFT * Math.max(0, t - sample.at);
}
/** An age on the monotonic clock is usable only if it is neither negative nor past `max`. */
const ageOk = (age, max) => Number.isFinite(age) && age >= 0 && age < max;

/**
 * deps:
 *   request(url, {signal})  reliability.request or a test double
 *   engine                  {index(), version(), copy(), want(version), refetch()}
 *   now()                   device wall clock in ms (only for the displayed offset)
 *   mono()                  monotonic clock in ms, the base of every age (invariant 5)
 *   online()                navigator.onLine !== false
 */
export function createStore({ request, engine, now = () => Date.now(),
  mono = () => globalThis.performance?.now() ?? now(), online = () => true, query }) {
  const gen = R.createGeneration();
  const listeners = new Set();
  let suspended = false;  // invariant 3: a guess was taken back
  let distrusted = null;  // invariant 4: the engine copy the server contradicted
  let sample = null;      // invariant 5: the best server-clock sample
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

  // The only writer. A guess that leaves the screen without agreement, and is
  // not replaced by a newer guess, suspends local answers (invariant 3).
  function set(patch, { agreed = false } = {}) {
    if (state.provisional && 'provisional' in patch && patch.provisional !== state.provisional
        && !patch.provisional && !agreed) suspended = true;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of listeners) fn(state);
  }

  // ── The server clock (invariant 5) ─────────────────────────────────────
  function noteClock(packets) {
    for (const packet of packets) {
      const next = clockSample(packet);
      if (!next) continue;
      const t = next.at;
      if (!sample || !ageOk(t - sample.at, CLOCK_MAX_AGE_MS)
          || clockUncertainty(next, t) <= clockUncertainty(sample, t)
          // The two cannot both be right (a clock jumped): trust the newer.
          || Math.abs(sample.server + (t - sample.at) - next.server) > clockUncertainty(next, t) + clockUncertainty(sample, t)) sample = next;
    }
  }

  /** A sample still usable now: never one from the monotonic future, or too old. */
  function usableSample() {
    return !!sample && ageOk(mono() - sample.at, CLOCK_MAX_AGE_MS);
  }

  /** The server's "now", carried forward from the sample on the monotonic clock. */
  function serverNow() {
    return sample.server + (mono() - sample.at);
  }

  /** Server time minus device time, for labels that start from the device clock. */
  function displayOffset() {
    return sample ? Math.round(serverNow() - now()) : null;
  }

  /** Whether "now" on the server is known well enough for this query. */
  function clockSafe(q) {
    if (!usableSample()) return false;
    if (q.day && q.at) return true; // a fixed moment: the clock plays no part
    const t = serverNow(), u = clockUncertainty(sample, mono());
    const lo = R.campusTime(new Date(t - u)), hi = R.campusTime(new Date(t + u + sample.rtt));
    return lo.day === hi.day && (!!q.at || lo.at === hi.at);
  }

  /** A live, verified snapshot accepted less than FRESH_MS ago (monotonic). */
  function fresh(c) {
    return !!c && !c.offline && c.verified && ageOk(mono() - c.acceptedAt, FRESH_MS);
  }

  // ── The local-answer gate ──────────────────────────────────────────────
  function localAllowed(q = state.target.query) {
    const c = state.confirmed;
    const version = engine.version();
    return !suspended && fresh(c)
      && !!engine.index() && !!version && version === c.version && engine.copy() !== distrusted
      && online() && !state.offline && clockSafe(q);
  }

  function serverClock() {
    const t = R.campusTime(new Date(serverNow()));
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

  // Keep the object identity of any panel whose data the server agrees with.
  function share(server, ...candidates) {
    const out = { ...server };
    for (const key of PANELS) {
      const match = candidates.find(c => c && c[key] !== undefined && same(c[key], server[key]));
      if (match) out[key] = match[key];
    }
    return out;
  }

  // Did the server say anything different from the guess on screen? A panel
  // the server failed to give is not a contradiction; it simply is not shown.
  function contradicts(guess, server, keys = ANSWERED) {
    if (!guess) return false;
    return keys.some(key => {
      if (key === 'heatmap' && server.heatmap?.failed) return false;
      return guess[key] !== undefined && !same(guess[key], server[key]);
    });
  }

  // A guessed panel the server failed to give: the guess is taken back without
  // agreement (invariant 3), though nothing shows the engine copy was wrong.
  function guessFailed(guess, server) {
    return !!guess?.heatmap && !guess.heatmap.failed && !!server.heatmap?.failed;
  }

  // Invariant 4: the copy that guessed wrong may not guess again.
  function distrust() {
    distrusted = engine.copy();
    engine.refetch?.();
  }

  // Invariant 10: an HTTP error keeps the headers it came with, so its version
  // is checked with the rest of the batch before the error itself is read.
  // Only a failure without an answer from the server (a timeout, no network)
  // has no version; a cancellation always propagates.
  const settled = promise => promise.then(packet => packet, error => {
    if (error.kind === 'cancelled') throw error;
    return { ...(error.packet || {}), error };
  });

  function settle(ticket, error) {
    if (!gen.current(ticket) || error.kind === 'cancelled') return;
    const kind = error.kind || (online() ? 'error' : 'offline');
    set({ provisional: null, busy: false, phase: kind,
      error: error.message || 'Could not load the schedule. Please retry.' });
  }

  async function confirmFull(ticket, target, retried) {
    const q = target.query;
    const params = R.queryParams(q), filtered = R.queryParams(q, true);
    const get = (path, qs) => settled(request(path + (qs.toString() ? `?${qs}` : ''), { signal: ticket.signal }));
    const [buildings, rooms, roster, info, detail, heatmap] = await Promise.all([
      get('/api/buildings', params), get('/api/rooms', filtered), get('/api/rooms/all', params),
      get('/api/schedule-info', new URLSearchParams()),
      target.room ? get('/api/room/schedule', detailParams(params, target.room)) : null,
      target.building ? get('/api/heatmap', new URLSearchParams({ building: target.building })) : null,
    ]);
    const packets = [buildings, rooms, roster, info, detail, heatmap].filter(Boolean);
    noteClock(packets);
    let meta;
    try {
      // Invariant 10: every version the batch was answered from, errors
      // included, must be one; then every context but the weekly heatmap's.
      // A saved copy's heatmap cannot be asked for again coherently: if it is
      // from another version it is only unavailable (heatOk below).
      const checked = packets.filter(p => p !== heatmap || p.cache !== 'offline');
      const versions = new Set([...checked.map(p => p.version), info.data?.schedule_version].filter(Boolean));
      if (versions.size > 1) {
        throw failure('inconsistent', 'The schedule changed during the update. Retry for a consistent answer.');
      }
      const failed = [buildings, rooms, roster, info].find(p => p.error)
        || (detail?.error && detail.error.status !== 404 ? detail : null);
      if (failed) throw failed.error;
      meta = R.snapshotMetadata([buildings, rooms, roster, ...(detail ? [detail] : [])]);
    } catch (error) {
      // Network-only (invariant 1): the retry never shows a guess.
      if (error.kind === 'inconsistent' && !retried && gen.current(ticket)) return run({ retried: true });
      throw error;
    }
    const missingRoom = !!detail?.error;
    if (![buildings.data, rooms.data, roster.data].every(Array.isArray) || !info.data || typeof info.data !== 'object'
        || (detail && !missingRoom && !Array.isArray(detail.data?.classes))) {
      throw failure('error', 'The server sent an unexpected answer. Please retry.');
    }
    if (meta.offline && (!meta.verified || roster.data.some(r => typeof r.matches_requested_window !== 'boolean'))) {
      throw failure('offline', 'The saved copy uses an older format. Reconnect and retry to check availability.');
    }
    // A 404 heatmap of this version is an answer; any other failure, or a
    // heatmap whose version could not be read, marks only it unavailable.
    const heatMissing = heatmap?.error?.status === 404 && !!heatmap.version;
    const heatOk = heatmap && !heatmap.error && heatmap.data && (!meta.version || heatmap.version === meta.version);
    const server = {
      query: q, version: meta.version, context: meta.context, fetchedAt: meta.fetchedAt,
      offline: meta.offline, verified: meta.verified, acceptedAt: mono(), local: false,
      buildings: buildings.data, rooms: rooms.data, roster: roster.data, info: info.data,
      detail: target.room ? { ...target.room, data: missingRoom ? null : detail.data } : null,
      heatmap: target.building ? (heatOk || heatMissing ? { building: target.building, version: meta.version, data: heatOk ? heatmap.data : null }
        : { building: target.building, version: meta.version, data: null, failed: true }) : null,
    };
    gen.commit(ticket, () => {
      const guess = state.provisional;
      const contradicted = contradicts(guess, server);
      const agreed = !contradicted && !guessFailed(guess, server);
      if (contradicted) distrust();
      const live = !server.offline && server.verified;
      set({ confirmed: share(server, guess, state.confirmed), provisional: null, busy: false, offset: displayOffset(), error: '',
        phase: server.offline ? 'offline' : !server.verified ? 'unverified' : server.roster.length ? 'success' : 'empty' },
      { agreed });
      if (live && agreed) suspended = false;
      if (live) {
        // distrust() has just asked for a fresh copy if this commit contradicted a guess.
        if (distrusted !== null && engine.copy() === distrusted && engine.version() === server.version) {
          if (!contradicted) engine.refetch?.();
        } else engine.want(server.version);
      }
    });
  }

  function run({ interactive = false, retried = false } = {}) {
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
    // An interaction that opens nothing and changes no query (closing a
    // panel) asks nothing. Anything else, an opening included (invariant 9),
    // is a full batch.
    const unchanged = interactive && fresh(c) && HEALTHY.has(state.phase) && queryKey(c.query) === queryKey(target.query)
      && (!target.room || roomMatches(c.detail, target.room)) && (!target.building || heatReady(c, target.building));
    if (unchanged) {
      set({ provisional: null, busy: false, requested });
      return Promise.resolve();
    }
    let provisional = null;
    if (interactive && localAllowed(target.query)) {
      try { provisional = localFull(c, target); }
      catch { provisional = null; }
    }
    set({ provisional, busy: true, requested, phase: c ? 'refreshing' : 'loading', error: '' });
    return confirmFull(ticket, target, retried).catch(error => settle(ticket, error));
  }

  return {
    get state() { return state; },
    subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
    /** A user interaction: change what the screen is about (only the fields given). */
    setTarget(patch) {
      const c = state.confirmed;
      // Invariant 9: a newly opened panel never inherits data kept from an
      // earlier open, so it is asked for again and only a guess shows meanwhile.
      const dropped = {};
      for (const { field, panel, opens } of OPENERS) {
        if (field in patch && opens(state.target[field], patch[field]) && c?.[panel]) dropped[panel] = null;
      }
      set({ target: { ...state.target, ...patch }, ...(Object.keys(dropped).length ? { confirmed: { ...c, ...dropped } } : {}) });
      return run({ interactive: true });
    },
    /** Refresh, Retry, the timer, a visibility change: always network-only. */
    refresh() { return run(); },
    goOffline() {
      gen.begin('offline'); // invariant 2: nothing in flight may land now
      set({ offline: true, provisional: null, busy: false, phase: TERMINAL.has(state.phase) ? state.phase : 'offline' });
    },
    goOnline() {
      set({ offline: false });
      return TERMINAL.has(state.phase) ? Promise.resolve() : run();
    },
    localAllowed,
    /** For tests and diagnostics. */
    get suspended() { return suspended; },
  };
}
