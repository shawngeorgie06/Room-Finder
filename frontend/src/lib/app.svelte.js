// UI state and actions. Data comes only from the store; this module decides
// what the user asked for (view, filters, open room/building, pins) and keeps
// the URL in step.
import { R } from './shared.js';
import { createStore, visible, TERMINAL, queryKey } from './store.js';
import { createEngineSource } from './engine-source.js';
import { readURL, writeURL, normalizeQuery } from './urlstate.js';
import { readPins, writePins, togglePin as toggle, pinKey, savedRooms } from './pins.js';
import { announce } from './announce.js';
import { clockFromHHMM, duration, stamp, toMinutes } from './time.js';
import { DEFAULT_SOON, byMostFree } from './status.js';

export const REFRESH_MS = 60_000;

const initial = readURL(globalThis.location?.search || '');
const engine = createEngineSource();
export const store = createStore({
  request: R.request, engine, online: () => globalThis.navigator?.onLine !== false, query: initial.query,
});

class App {
  data = $state.raw(store.state);
  view = $state(initial.view);
  freeAllDay = $state(initial.freeAllDay);
  saved = $state(initial.saved);
  soon = $state(initial.soon);
  pins = $state.raw(readPins());
  room = $state.raw(initial.room);
  building = $state('');
  filtersOpen = $state(false);
  finderOpen = $state(false);
  searchOpen = $state(false);
  cookieOpen = $state(false);
  now = $state(Date.now());
  nextRefreshAt = $state(Date.now() + REFRESH_MS);
  position = $state.raw(null);
  buildingSort = $state('free');
  hideFull = $state(true);
  finderSort = $state('time');

  shown = $derived(visible(this.data));
  query = $derived(this.data.target.query);
  buildings = $derived(this.shown?.buildings ?? []);
  names = $derived(new Map(this.buildings.map(b => [b.building, b.building_metadata?.name || ''])));
  roster = $derived(this.shown?.roster);
  /** Rooms view list: the server's free-room answer, optionally only rooms free all day. */
  freeRooms = $derived(this.shown ? (this.freeAllDay ? this.shown.rooms.filter(r => r.minutes_until_next === null) : this.shown.rooms) : []);
  savedList = $derived(savedRooms(this.pins, this.roster));
  terminal = $derived(TERMINAL.has(this.data.phase));
}

export const app = new App();

store.subscribe(state => { app.data = state; });

// ── Labels ───────────────────────────────────────────────────────────────
/** The query moment, said once: "Now", "Last known" or "Planning". */
export function contextParts(snapshot = app.shown, query = app.query) {
  const ctx = snapshot?.context;
  const live = R.campusTime(new Date(app.now + (app.data.offset ?? 0)));
  const day = ctx?.day || query.day || live.day;
  const at = ctx?.at || query.at || live.at;
  // An unparseable time is a validation problem, never a "planned" moment.
  const preview = ctx ? ctx.preview : Boolean(query.day || toMinutes(query.at) !== null);
  // Data the last refresh could not renew is a last-known answer, never "Now".
  const stale = snapshot && (snapshot.offline || !['success', 'empty', 'refreshing', 'loading'].includes(app.data.phase));
  const lead = preview ? 'Planning for' : stale ? 'Last known' : 'Now';
  const q = snapshot?.query || query;
  const window = q.until ? `until ${clockFromHHMM(q.until)}` : q.for ? `for ${duration(q.for)} or more` : '';
  return { lead, day, time: clockFromHHMM(at), window, preview, offline: !!stale };
}

export function contextSentence(snapshot, query) {
  const p = contextParts(snapshot, query);
  return `${p.lead} ${p.day} ${p.time}${p.window ? `, ${p.window}` : ''}`;
}

export const receipt = () => (app.data.confirmed ? stamp(app.data.confirmed.fetchedAt, app.now) : '');
export const buildingName = code => app.names.get(code) || '';

// ── Actions ──────────────────────────────────────────────────────────────
export function setView(view) {
  app.view = view;
  if (view === 'rooms' && app.searchOpen) app.searchOpen = false;
}

/** Validate a draft and commit it; returns an error message or ''. */
export function applyQuery(draft) {
  const query = normalizeQuery(draft);
  const error = R.validateQuery(query, '00:00');
  if (error) return error;
  store.setTarget({ query });
  return '';
}

export function setBuildingFilter(code) {
  store.setTarget({ query: normalizeQuery({ ...app.query, building: code }) });
}

export function openRoom(building, room) {
  app.room = { building, room };
  store.setTarget({ room: { building, room } });
}

export function closeRoom() {
  app.room = null;
  store.setTarget({ room: null });
}

export function openBuilding(code) {
  app.building = code;
  store.setTarget({ building: code });
}

export function closeBuilding() {
  app.building = '';
  store.setTarget({ building: '' });
}

export function isPinned(building, room) {
  return app.pins.includes(pinKey(building, room));
}

export function togglePin(building, room) {
  const was = isPinned(building, room);
  app.pins = toggle(app.pins, building, room);
  writePins(app.pins);
  announce(`${building} ${room} ${was ? 'removed from' : 'added to'} saved rooms.`);
}

export function refreshNow() {
  app.nextRefreshAt = Date.now() + REFRESH_MS;
  return store.refresh();
}

export function editFilters() {
  app.finderOpen = false;
  app.filtersOpen = true;
}

export function finderRooms() {
  const roster = app.roster || [];
  const building = app.query.building;
  return roster.filter(r => r.empty !== false && r.matches_requested_window !== false && (!building || r.building === building))
    .sort(byMostFree);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { globalThis.prompt?.('Copy this link:', text); return false; }
}

// ── Announcements: once per meaningful change ──────────────────────────────
let lastSignature = '';
store.subscribe(state => {
  if (state.busy && !state.error) return;
  if (['loading', 'refreshing'].includes(state.phase)) return;
  const c = state.confirmed;
  const signature = JSON.stringify([state.phase, state.error, queryKey(state.target.query), c?.version,
    c?.roster?.map(r => [r.building, r.room, r.empty, r.matches_requested_window])]);
  if (signature === lastSignature) return;
  lastSignature = signature;
  const ok = ['success', 'empty'].includes(state.phase);
  const count = c ? `${c.rooms.length} ${c.rooms.length === 1 ? 'room' : 'rooms'} free.` : '';
  announce(ok ? `${contextSentence(c, state.target.query)}. ${state.phase === 'empty' ? 'No rooms in this schedule.' : count}`
    : state.error || 'Could not update rooms.');
});

// ── Start-up ─────────────────────────────────────────────────────────────
export function start() {
  $effect.root(() => {
    $effect(() => {
      const url = writeURL({ view: app.view, query: app.query, freeAllDay: app.freeAllDay, saved: app.saved, soon: app.soon, room: app.room });
      history.replaceState(history.state, '', url || location.pathname);
    });
  });
  store.setTarget({ room: app.room });
  const scheduled = () => {
    if (TERMINAL.has(store.state.phase)) return;
    refreshNow();
  };
  setInterval(() => { app.now = Date.now(); }, 1000);
  setInterval(scheduled, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduled(); });
  window.addEventListener('online', () => { app.nextRefreshAt = Date.now() + REFRESH_MS; store.goOnline(); });
  window.addEventListener('offline', () => store.goOffline());
}

export { DEFAULT_SOON };
