// URL <-> app state. Parameter names are a public contract: shared links,
// bookmarks and the service worker's home allowlist all depend on them.
import { R } from './shared.js';
import { DEFAULT_SOON } from './status.js';

// 'dashboard' is the Campus tab: the map and the building list together.
export const VIEWS = ['dashboard', 'rooms', 'settings'];

/** The server reads `for` with int() and floors it at 0; mirror that so the
 * client never rejects a duration the server would accept. */
export function normalizeFor(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

export function normalizeQuery(query) {
  return Object.freeze({
    day: query.day || '', at: query.at || '', for: normalizeFor(query.for),
    until: query.until || '', building: query.building || '',
  });
}

/** Legacy room links are BLDG-ROOM split at the first dash; roomBuilding pins hyphenated buildings. */
export function parseRoomParam(room, roomBuilding) {
  if (!room || room.indexOf('-') <= 0) return null;
  if (roomBuilding && room.startsWith(roomBuilding + '-') && room.length > roomBuilding.length + 1) {
    return { building: roomBuilding, room: room.slice(roomBuilding.length + 1) };
  }
  const i = room.indexOf('-');
  return { building: room.slice(0, i), room: room.slice(i + 1) };
}

export function roomParams(target) {
  const params = { room: `${target.building}-${target.room}` };
  // Only needed when the first-dash rule would split it differently.
  const legacy = parseRoomParam(params.room, '');
  if (!legacy || legacy.building !== target.building || legacy.room !== target.room) params.roomBuilding = target.building;
  return params;
}

export function readURL(search) {
  const params = new URLSearchParams(search);
  let view = params.get('view') || 'dashboard';
  if (view === 'buildings' || view === 'map') view = 'dashboard'; // links from before the tabs merged
  if (!VIEWS.includes(view)) view = 'dashboard';
  const soonRaw = Number(params.get('soon'));
  return {
    view,
    query: normalizeQuery(R.readQuery(params)),
    freeAllDay: params.get('freeAllDay') === '1',
    saved: params.get('saved') === '1',
    soon: Number.isFinite(soonRaw) && soonRaw > 0 && soonRaw <= 1440 ? soonRaw : DEFAULT_SOON,
    room: parseRoomParam(params.get('room'), params.get('roomBuilding')),
  };
}

export function writeURL({ view, query, freeAllDay, saved, soon, room }) {
  const params = R.queryParams(query, true);
  if (view && view !== 'dashboard') params.set('view', view);
  if (freeAllDay) params.set('freeAllDay', '1');
  if (saved) params.set('saved', '1');
  if (soon !== DEFAULT_SOON) params.set('soon', String(soon));
  if (room) for (const [key, value] of Object.entries(roomParams(room))) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : '';
}
