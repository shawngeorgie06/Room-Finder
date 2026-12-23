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
 * Invariants:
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
 *  9. Opening a panel clears its retained answer and checks with the server.
 *     Only a local answer may show while waiting (invariant 1).
 *     - A room open asks for that room alone, at the minute on screen, when
 *       the confirmed snapshot can vouch for that minute (live, verified,
 *       healthy, same query, under FRESH_MS old, no full request pending).
 *       A live answer matching the snapshot's version and pinned context
 *       commits only the detail panel. A mismatch, offline replay or failure
 *       clears the guess and starts a network-only full refresh.
 *     - Any other opening (a building, a room when the snapshot cannot
 *       vouch for its minute) is one full batch at the live or previewed
 *       minute, like a refresh, so the tiles and the panel agree.
 * 10. Required packets in a full batch must be coherent. An HTTP error
 *     carries the version (and context) it was
 *     answered from, compared before the error is read. A 404 room of the
 *     batch's version is an answer ("not in this schedule"); any other error
 *     of that version is a failure; another version is an incoherent batch,
 *     retried once. The weekly heatmap is optional: one that fails, is of
 *     another version after the retry, or is malformed is stored as failed
 *     (invariant 7) and the availability panels still commit.
 * 11. A contradiction rolls back at once. As each response of a request
 *     arrives, it is compared with the guess for its panel (data, version,
 *     context); on the first disagreement the whole provisional layer leaves
 *     the screen (back to confirmed, with Loading for the opened panel),
 *     without waiting for the rest. The final commit stays atomic.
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
/** A weekly heatmap payload the panel can draw: anything else is "unavailable". */
export function heatShape(data) {
  const { days, hours, total_rooms: total } = data ?? {};
  return Number.isInteger(total) && total >= 0
    && Array.isArray(hours) && hours.length > 0 && new Set(hours).size === hours.length
    && hours.every(hour => Number.isInteger(hour) && hour >= 0 && hour < 24)
    && Array.isArray(days) && days.length === DAYS.length
    && days.every(counts => Array.isArray(counts) && counts.length === hours.length
      && counts.every(count => Number.isInteger(count) && count >= 0 && count <= total));
}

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
  let pending = null;     // what the request in flight is: 'room' (invariant 9) or 'full'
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

  /**
   * Whether a live window may have ended on the server by now. Only used to
   * route a request to the server (never to reject it), so it errs late: the
   * latest the server's time can be.
   */
  function windowMayHaveEnded(q) {
    if (!q.until || q.at) return false;
    if (!usableSample()) return true;
    const latest = R.campusTime(new Date(serverNow() + clockUncertainty(sample, mono()) + sample.rtt));
    return !!R.validateQuery(q, latest.at) || latest.day !== state.confirmed?.context?.day;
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

  // Invariant 9: a room-only open asks at the snapshot's own minute, so the
  // sheet never mixes two moments. Setting both fields makes even a partial
  // preview exact, and the server labels the answer a preview.
  function pinnedParams(c) {
    const params = R.queryParams(c.query);
    params.set('day', c.context.day);
    params.set('at', c.context.at);
    return params;
  }

  function localRoom(c, target) {
    return { ...c, local: true, detail: { ...target.room,
      data: orMissing(() => ask('/api/room/schedule', detailParams(pinnedParams(c), target.room), serverClock()).data) } };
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

  // Invariant 11: does this one response disagree with the guess for its
  // panel? A failure without an answer (no version, or another error of the
  // same version) is not a disagreement; the final commit judges it.
  function packetContradicts(guess, key, packet, context = guess?.context) {
    if (!guess || !packet) return false;
    // The weekly heatmap is optional: one of another version is retried, then
    // marked failed (invariant 10); it says nothing against the engine.
    if (key === 'heatmap' && packet.version && packet.version !== guess.version) return false;
    if (packet.version && packet.version !== guess.version) return true;
    const infoVersion = packet.data?.schedule_version;
    if (key === 'info') return !!infoVersion && infoVersion !== guess.version;
    if (key !== 'heatmap' && packet.context && !same(packet.context, context)) return true;
    if (packet.error && !(packet.error.status === 404 && (key === 'detail' || key === 'heatmap'))) return false;
    if (key === 'heatmap' && !packet.error && !heatShape(packet.data)) return false;
    const data = packet.error ? null : packet.data;
    if (key === 'detail') return !!guess.detail && !same(guess.detail.data, data);
    if (key === 'heatmap') return !!guess.heatmap && !same(guess.heatmap.data, data);
    return guess[key] !== undefined && !same(guess[key], data);
  }

  // Drop the guess now, without waiting for the rest of the request. Returns
  // whether it did, so the commit knows the guess was contradicted.
  function rollBack(ticket, guess, key, packet, context) {
    if (!gen.current(ticket) || !guess || state.provisional !== guess || !packetContradicts(guess, key, packet, context)) return false;
    distrust();
    set({ provisional: null });
    return true;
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
    set({ provisional: null, busy: false, offset: displayOffset(), phase: kind, // a refusal tells the server's time too
      error: error.message || 'Could not load the schedule. Please retry.' });
  }

  async function confirmFull(ticket, target, retried, contradictedBefore) {
    const q = target.query;
    const params = R.queryParams(q), filtered = R.queryParams(q, true);
    const guess = state.provisional;
    // A request made because a guess was contradicted never lifts the
    // suspension (invariant 3), even with no guess left on screen.
    let rolledBack = contradictedBefore;
    // Invariant 11: each response is compared with the guess as it lands.
    const get = (key, path, qs) => settled(request(path + (qs.toString() ? `?${qs}` : ''), { signal: ticket.signal }))
      .then(packet => { if (rollBack(ticket, guess, key, packet)) rolledBack = true; return packet; });
    const [buildings, rooms, roster, info, detail, heatmap] = await Promise.all([
      get('buildings', '/api/buildings', params), get('rooms', '/api/rooms', filtered), get('roster', '/api/rooms/all', params),
      get('info', '/api/schedule-info', new URLSearchParams()),
      target.room ? get('detail', '/api/room/schedule', detailParams(params, target.room)) : null,
      target.building ? get('heatmap', '/api/heatmap', new URLSearchParams({ building: target.building })) : null,
    ]);
    if (!gen.current(ticket)) return;
    const required = [buildings, rooms, roster, info, detail].filter(Boolean);
    noteClock([...required, heatmap]);
    let meta;
    try {
      // Invariant 10: every version the availability packets were answered
      // from, errors included, must be one; then every context. The weekly
      // heatmap is optional: another version is retried once with the batch,
      // then marks only it unavailable (heatOk below). A saved copy's heatmap
      // cannot be asked for again coherently, so it is never retried.
      const versions = new Set([...required.map(p => p.version), info.data?.schedule_version].filter(Boolean));
      if (versions.size > 1) {
        throw failure('inconsistent', 'The schedule changed during the update. Retry for a consistent answer.');
      }
      const failed = [buildings, rooms, roster, info].find(p => p.error)
        || (detail?.error && detail.error.status !== 404 ? detail : null);
      if (failed) throw failed.error;
      meta = R.snapshotMetadata([buildings, rooms, roster, ...(detail ? [detail] : [])]);
      const heatAnswered = heatmap?.error ? heatmap.error.status === 404 : heatShape(heatmap?.data);
      if (!retried && heatAnswered && heatmap.cache !== 'offline' && heatmap.version && meta.version && heatmap.version !== meta.version) {
        return run({ retried: true, contradicted: rolledBack });
      }
    } catch (error) {
      // Network-only (invariant 1): the retry never shows a guess.
      if (error.kind === 'inconsistent' && !retried && gen.current(ticket)) return run({ retried: true, contradicted: rolledBack });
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
    const heatMissing = heatmap?.error?.status === 404 && !!heatmap.version && heatmap.version === meta.version;
    const heatOk = heatmap && !heatmap.error && heatShape(heatmap.data) && !!heatmap.version && heatmap.version === meta.version;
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
      const late = contradicts(guess, server);
      const contradicted = rolledBack || late;
      const agreed = !contradicted && !guessFailed(guess, server);
      if (late) distrust();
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

  // Invariant 9: one request for the opened room, at the snapshot's minute.
  async function confirmRoom(ticket, c, target) {
    const guess = state.provisional;
    const packet = await settled(request(`/api/room/schedule?${detailParams(pinnedParams(c), target.room)}`, { signal: ticket.signal }));
    if (!gen.current(ticket)) return;
    noteClock([packet]);
    const context = { ...c.context, preview: true };
    const missing = packet.error?.status === 404;
    const coherent = packet.cache !== 'offline' && packet.version === c.version && same(packet.context, context)
      && (missing || (!packet.error && Array.isArray(packet.data?.classes)));
    if (!coherent) {
      const contradicted = rollBack(ticket, guess, 'detail', packet, context);
      return run({ contradicted });
    }
    gen.commit(ticket, () => {
      const server = { ...c, detail: { ...target.room, data: missing ? null : packet.data } };
      const contradicted = contradicts(guess && state.provisional === guess ? guess : null, server, ['detail']);
      if (contradicted) distrust();
      set({ confirmed: share(server, state.provisional, c), provisional: null, busy: false, offset: displayOffset() },
        { agreed: !contradicted });
    });
  }

  function run({ interactive = false, openingRoom = false, openingBuilding = false, retried = false, contradicted = false } = {}) {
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
    const reusable = fresh(c) && HEALTHY.has(state.phase) && queryKey(c.query) === queryKey(target.query);
    // An interaction that closes a panel can reuse the remaining answers.
    const unchanged = interactive && reusable && !openingRoom && !openingBuilding
      && (!target.room || roomMatches(c.detail, target.room)) && (!target.building || heatReady(c, target.building));
    if (unchanged) {
      set({ provisional: null, busy: false, requested });
      return Promise.resolve();
    }
    // Invariant 9: a room opened on a snapshot that can vouch for its minute
    // asks for that room alone. A live window that may have ended since is
    // the server's call for the whole screen (like master's refresh()).
    const roomOnly = openingRoom && !openingBuilding && reusable && !!c.context && (!state.busy || pending === 'room')
      && !windowMayHaveEnded(target.query);
    let provisional = null;
    if (interactive && localAllowed(target.query)) {
      try { provisional = roomOnly ? localRoom(c, target) : localFull(c, target); }
      catch { provisional = null; }
    }
    pending = roomOnly ? 'room' : 'full';
    set({ provisional, busy: true, requested, phase: roomOnly ? state.phase : c ? 'refreshing' : 'loading', error: '' });
    const work = roomOnly ? confirmRoom(ticket, c, target) : confirmFull(ticket, target, retried, contradicted);
    return work.catch(error => settle(ticket, error));
  }

  return {
    get state() { return state; },
    subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
    /**
     * A user interaction: change what the screen is about (only the fields given).
     * reopen names fields whose panel opens now even though the value is the
     * one already targeted (the map's chosen building opened as a full panel).
     */
    setTarget(patch, { reopen = [] } = {}) {
      const c = state.confirmed;
      // Invariant 9: a newly opened panel never inherits data kept from an
      // earlier open, so it is asked for again and only a guess shows meanwhile.
      const opened = OPENERS.filter(({ field, opens }) => field in patch
        && (opens(state.target[field], patch[field]) || (reopen.includes(field) && !!patch[field])));
      const dropped = Object.fromEntries(opened.filter(({ panel }) => c?.[panel]).map(({ panel }) => [panel, null]));
      set({ target: { ...state.target, ...patch }, ...(Object.keys(dropped).length ? { confirmed: { ...c, ...dropped } } : {}) });
      return run({ interactive: true, openingRoom: opened.some(({ field }) => field === 'room'),
        openingBuilding: opened.some(({ field }) => field === 'building') });
    },
    /** Refresh, Retry, the timer, a visibility change: always network-only. */
    refresh() { return run(); },
    /**
     * Put back a query the app chose, not the user (undoing a rejected quick
     * filter): network-only like a refresh (invariant 1), and only if the target
     * is still the one being undone (`expected`), so a newer choice always wins.
     */
    restore(query, expected) {
      if (queryKey(state.target.query) !== expected) return Promise.resolve();
      set({ target: { ...state.target, query } });
      return run();
    },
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
