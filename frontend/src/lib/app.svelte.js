// UI state and actions. Data comes only from the store; this module decides
// what the user asked for (view, filters, open room/building, pins) and keeps
// the URL in step.
import { tick } from 'svelte';
import { R } from './shared.js';
import { createStore, visible, TERMINAL, queryKey } from './store.js';
import { createEngineSource } from './engine-source.js';
import { readURL, writeURL, normalizeQuery } from './urlstate.js';
import { readPins, writePins, togglePin as toggle, pinKey, savedRooms } from './pins.js';
import { announce } from './announce.js';
import { clockFromHHMM, duration, stamp, toMinutes } from './time.js';
import { DEFAULT_SOON, byMostFree, fitsQuery, freeCount, freeRestOfDay } from './status.js';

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
  /** The building picked on the map: its card shows, the panel does not open. */
  mapBuilding = $state('');
  /** A quick filter that could not be applied, and the query it belongs to (it shows only there). */
  spanError = $state('');
  spanErrorFor = $state('');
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
  roster = $derived(this.shown?.roster);
  /** Each building's counts, for the same rooms the list would show there. */
  buildings = $derived.by(() => {
    const all = this.shown?.buildings ?? [];
    if (!this.freeAllDay || !this.roster) return all;
    const free = new Map();
    for (const r of this.roster) if (this.fits(r)) free.set(r.building, (free.get(r.building) ?? 0) + 1);
    return all.map(b => ({ ...b, matching_rooms: free.get(b.building) ?? 0 }));
  });
  names = $derived(new Map(this.buildings.map(b => [b.building, b.building_metadata?.name || ''])));
  /** Rooms view list: the server's free-room answer, optionally only rooms free all day. */
  freeRooms = $derived(this.shown ? (this.freeAllDay ? this.shown.rooms.filter(freeRestOfDay) : this.shown.rooms) : []);
  savedList = $derived(savedRooms(this.pins, this.roster));
  terminal = $derived(TERMINAL.has(this.data.phase));

  /** Whether a room passes every filter that is on, wherever rooms are counted. */
  fits(room) {
    return fitsQuery(room) && (!this.freeAllDay || freeRestOfDay(room));
  }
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
  return { lead, day, time: clockFromHHMM(at), time24: at, window, preview, offline: !!stale };
}

export function contextSentence(snapshot, query) {
  const p = contextParts(snapshot, query);
  return `${p.lead} ${p.day} ${p.time}${p.window ? `, ${p.window}` : ''}`;
}

export const receipt = () => (app.data.confirmed ? stamp(app.data.confirmed.fetchedAt, app.now) : '');
export const buildingName = code => app.names.get(code) || '';

// ── Actions ──────────────────────────────────────────────────────────────
export function setView(view) {
  if (view !== 'dashboard' && app.mapBuilding) clearMapBuilding();
  app.view = view;
  if (view === 'rooms' && app.searchOpen) app.searchOpen = false;
}

// ── Between the room list and the map (phones, where one hides the other) ──
// The chosen time stays as it is, and so does the building being looked at.
let listSpot = null; // where the list was left: { key, y, room, top }
const listKey = () => JSON.stringify([queryKey(app.query), app.saved, app.freeAllDay]);

/** The first room in view and its height on the screen. Rows off screen only have
    an estimated height, so a page offset alone would come back to another row. */
function leaveList() {
  const row = [...document.querySelectorAll('#rooms-list [data-room-key]')].find(el => el.getBoundingClientRect().bottom > innerHeight / 3);
  listSpot = { key: listKey(), y: scrollY, room: row?.dataset.roomKey, top: row?.getBoundingClientRect().top };
}

/** Back to that room; its neighbours take their real height a frame later. */
function returnToList() {
  const { y, room, top } = listSpot?.key === listKey() ? listSpot : { y: 0 };
  const find = () => (y && room ? document.querySelector(`#rooms-list [data-room-key="${CSS.escape(room)}"]`) : null);
  const align = frames => {
    const row = find();
    if (row) scrollBy(0, row.getBoundingClientRect().top - top);
    if (row && frames) requestAnimationFrame(() => align(frames - 1));
    else showFocus(row);
  };
  scrollTo(0, y);
  align(2);
}

/** Focus never rests out of sight: on a short screen "View map" scrolls with the
    page, so back down the list the room returned to takes focus instead. */
function showFocus(row) {
  const button = document.activeElement;
  if (button?.dataset.focusKey !== 'view-map') return;
  const { top, bottom } = button.getBoundingClientRect();
  const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(button); // the bars pinned over the page
  // The browser rounds the scroll, so a button it has just brought into view can sit a fraction past its margin.
  if (top >= parseFloat(scrollMarginTop) - 1 && bottom <= innerHeight - parseFloat(scrollMarginBottom) + 1) return;
  const target = row?.querySelector('.row') ?? button;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest' });
}

/** Keyboard and screen-reader focus follows to the button that leads back. */
async function focusSwitch(key) {
  await tick();
  document.querySelector(`[data-focus-key="${key}"]`)?.focus({ preventScroll: true });
}

/** From the list to the map; a list filtered to one building opens its card. */
export function viewMap() {
  const code = app.saved ? '' : app.query.building;
  const known = app.buildings.some(b => b.building === code);
  leaveList();
  setView('dashboard');
  if (known) selectMapBuilding(code);
  announce(known ? `Map, showing ${buildingName(code) || code}.` : 'Map of campus.');
  return focusSwitch('view-rooms');
}

/** From the map to the list; an open building card filters the list to it. */
export async function viewRooms() {
  const code = app.mapBuilding;
  setView('rooms');
  if (code) {
    app.saved = false;
    if (app.query.building !== code) setBuildingFilter(code);
  }
  announce(app.saved ? 'Saved rooms.' : app.query.building ? `Free rooms in ${buildingName(app.query.building) || app.query.building}.` : 'Free rooms.');
  await focusSwitch('view-map');
  returnToList();
}

/** Filters, applied: the rest-of-day choice changes only what is shown, so with
    the same query there is no new answer to read the count out. */
export function applyFilters(draft, { soon, freeAllDay }) {
  const asked = queryKey(app.query);
  const error = applyQuery(draft);
  if (error) return error;
  app.soon = soon;
  if (queryKey(app.query) === asked) setFreeAllDay(freeAllDay);
  else app.freeAllDay = freeAllDay;
  return '';
}

/** Only rooms free for the rest of the day, or any: filters the answer already here. */
export function setFreeAllDay(on) {
  if (pendingSpan?.key === queryKey(app.query)) pendingSpan.allDay = on;
  if (on === app.freeAllDay) return;
  app.freeAllDay = on;
  sayCount();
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
  const query = normalizeQuery({ ...app.query, building: code });
  // A quick filter still waiting for its answer can be undone in this building too.
  if (pendingSpan?.key === queryKey(app.query)) {
    pendingSpan = { ...pendingSpan, key: queryKey(query) };
  }
  store.setTarget({ query });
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
  // Opening the panel is an opening even when the map's card already targets
  // this building (invariant 9): its rows and week are asked for again.
  store.setTarget({ building: code }, { reopen: ['building'] });
}

export function closeBuilding() {
  app.building = '';
  // Back on the map, the card's building stays the target (its heatmap and counts).
  store.setTarget({ building: app.view === 'dashboard' ? app.mapBuilding : '' });
}

/** Pick a building on the map: the store targets it (heatmap included), no panel opens. */
export function selectMapBuilding(code) {
  app.mapBuilding = code;
  store.setTarget({ building: code });
}

export function clearMapBuilding() {
  app.mapBuilding = '';
  if (!app.building) store.setTarget({ building: '' });
}

/** The quick filters on the map and the room list: free from the start time, for 30 or 60 minutes, or until 11:59 PM. */
export const SPANS = [
  { id: 'now', label: 'Now' },
  { id: '30', label: '30m+' },
  { id: '60', label: '1h+' },
  { id: 'day', label: 'All day' },
];
export function currentSpan(query = app.query) {
  // "Only rooms free for the rest of the day" (Filters, or a link) asks the same thing.
  if (app.freeAllDay || query.until === '23:59') return 'day';
  if (query.until) return '';
  if (query.for === 30) return '30';
  if (query.for === 60) return '60';
  return query.for ? '' : 'now';
}
/** The quick-filter error, only while its query is the one on screen. */
export const currentSpanError = () => (app.spanError && app.spanErrorFor === queryKey(app.query) ? app.spanError : '');
// A quick filter the server then rejects (a live window that ended at the
// clock boundary) is undone: the length of the last confirmed answer comes back,
// and the day, start time and building stay as they are.
let pendingSpan = null; // { key: the query it asked, length: { until, for }, allDay }

/** The campus clock (server-corrected), HH:MM. */
const campusNow = () => R.campusTime(new Date(Date.now() + (app.data.offset ?? 0))).at;

/** Whether a length still fits in the day from the query's start. */
function lengthFits(query) {
  const start = toMinutes(query.at || campusNow());
  if (start === null) return true;
  return query.until ? toMinutes(query.until) > start : start + (query.for || 0) <= 24 * 60;
}

/** The count on screen, in words: the map's open card or whole campus, or what the list shows. */
export function roomCount() {
  const onMap = app.view === 'dashboard';
  const words = n => (n === 1 ? 'room' : 'rooms');
  if (!onMap && app.saved) return `${app.savedList.length} saved ${words(app.savedList.length)}`;
  const building = onMap ? app.mapBuilding : app.shown?.query.building;
  let n = app.freeRooms.length;
  if (onMap) {
    n = building ? (app.roster ?? []).filter(r => r.building === building && app.fits(r)).length
      : app.buildings.reduce((sum, b) => sum + freeCount(b), 0);
  }
  return `${n} ${words(n)} free${app.freeAllDay ? ' for the rest of the day' : ''}${building ? ` in ${building}` : ''}`;
}
/** Read the count out after a change that asks the server nothing new. */
function sayCount() {
  if (!app.shown && !(app.view === 'rooms' && app.saved)) return;
  lastCount = roomCount();
  announce(`${lastCount}.`);
}

export function setSaved(on) {
  if (app.saved === on) return;
  app.saved = on;
  if (on || app.shown) sayCount();
  else announce('Showing free rooms.');
}

function spanFail(message, query = app.query) {
  app.spanError = message;
  app.spanErrorFor = queryKey(query);
  return message;
}

export function setSpan(id) {
  if (id === 'day' && app.freeAllDay) return ''; // already so
  const prev = app.query;
  const base = { ...prev, until: '', for: 0 };
  if (id === '30') base.for = 30;
  if (id === '60') base.for = 60;
  if (id === 'day') base.until = '23:59';
  // The start is the planned time, or the campus clock (server-corrected) when live.
  const startAt = base.at || campusNow();
  const start = toMinutes(startAt);
  if (start !== null && base.for && start + base.for > 24 * 60) {
    return spanFail(`Only ${duration(24 * 60 - start)} are left in the day after ${clockFromHHMM(startAt)}. Pick a shorter time or an earlier start.`);
  }
  if (start !== null && base.until && toMinutes(base.until) <= start) {
    return spanFail(`It's already ${clockFromHHMM(startAt)}, so there's nothing left of the day to filter by.`);
  }
  const key = queryKey(normalizeQuery(base));
  app.spanError = '';
  const allDay = pendingSpan?.key === queryKey(prev) ? pendingSpan.allDay : app.freeAllDay;
  if (key === queryKey(prev)) { // the query already on screen: nothing to send
    setFreeAllDay(false);
    return '';
  }
  const { until, for: minutes } = store.state.confirmed?.query ?? prev;
  const error = applyQuery(base);
  if (error) return spanFail(error);
  app.freeAllDay = false;
  pendingSpan = { key, length: { until, for: minutes }, allDay };
  settleSpan(store.state); // refused before any request went out
  return '';
}

function settleSpan(state) {
  if (!pendingSpan) return;
  const span = pendingSpan;
  // Another choice since, Back and Forward included, is not ours to undo.
  if (queryKey(state.target.query) !== span.key) { pendingSpan = null; return; }
  if (state.busy) return;
  if (['success', 'empty'].includes(state.phase)) pendingSpan = null; // accepted
  if (!TERMINAL.has(state.phase)) return; // offline or failed: the answer is still to come
  pendingSpan = null;
  queueMicrotask(() => { // outside the store's own notification
    const refused = store.state.target.query;
    if (queryKey(refused) !== span.key) return; // a newer choice since
    let query = normalizeQuery({ ...refused, ...span.length });
    const restoredPrevious = span.length !== null && lengthFits(query);
    if (!restoredPrevious) query = normalizeQuery({ ...refused, until: '', for: 0 });
    if (span.allDay) app.freeAllDay = true;
    store.restore(query, span.key);
    // The minute can turn before the server sees the old length: refused as well, it is taken off.
    if (query.until || query.for) {
      pendingSpan = { key: queryKey(query), length: null, allDay: app.freeAllDay };
    }
    spanFail(restoredPrevious ? 'That filter has run out for today, so the previous one is back.' : 'That filter has run out for today, so it was taken off.', query);
    settleSpan(store.state); // refused before any request went out
  });
}
store.subscribe(settleSpan);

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
let lastCount = '';
store.subscribe(state => {
  if (state.busy && !state.error) return;
  if (['loading', 'refreshing'].includes(state.phase)) return;
  const c = state.confirmed;
  const ok = ['success', 'empty'].includes(state.phase);
  // A new choice is published before its request starts: the answer still held is the last choice's.
  if (ok && c && queryKey(c.query) !== queryKey(state.target.query)) return;
  const count = ok && (state.phase === 'success' || (app.view === 'rooms' && app.saved)) ? roomCount() : '';
  const signature = JSON.stringify([state.phase, state.error, queryKey(state.target.query), c?.version,
    c?.roster?.map(r => [r.building, r.room, r.empty, r.matches_requested_window])]);
  if (signature === lastSignature && count === lastCount) return;
  lastSignature = signature;
  lastCount = count;
  announce(ok ? `${contextSentence(c, state.target.query)}. ${count ? `${count}.` : 'No rooms in this schedule.'}`
    : state.error || 'Could not update rooms.');
});

// ── Start-up ─────────────────────────────────────────────────────────────
/** Back and Forward within the page (e.g. after the skip link's #content): the URL wins. */
function applyURL() {
  const next = readURL(location.search);
  // Another entry in the history (the skip link's is the same page): a quick filter
  // chosen on the one just left is not undone in this one, even if both ask the same.
  const moved = writeURL(next) !== currentURL();
  const asked = queryKey(app.query);
  if (moved) pendingSpan = null;
  app.view = next.view;
  app.freeAllDay = next.freeAllDay;
  app.saved = next.saved;
  app.soon = next.soon;
  app.room = next.room;
  if (next.view !== 'dashboard') app.mapBuilding = '';
  store.setTarget({ query: next.query, room: next.room, building: app.building || app.mapBuilding || '' });
  if (moved && queryKey(next.query) === asked) sayCount();
}

const currentURL = () => writeURL({ view: app.view, query: app.query, freeAllDay: app.freeAllDay, saved: app.saved, soon: app.soon, room: app.room });

export function start() {
  window.addEventListener('popstate', applyURL);
  $effect.root(() => {
    $effect(() => {
      history.replaceState(history.state, '', currentURL() || location.pathname);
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
