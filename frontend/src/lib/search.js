// As-you-type search over buildings and rooms. Pure: the caller supplies the
// buildings list (with server metadata names) and the full room roster.
import { byMostFree, freeCount } from './status.js';

const STOPWORDS = new Set(['floor', 'fl', 'the', 'room', 'rooms', 'building', 'bldg', 'hall', 'at']);
const FLOOR_ALIASES = {
  ground: 0, grd: 0, gnd: 0, basement: 0, bsmt: 0,
  first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3,
  fourth: 4, '4th': 4, fifth: 5, '5th': 5, sixth: 6, '6th': 6, seventh: 7, '7th': 7,
};
export const MAX_BUILDINGS = 6;
export const MAX_ROOMS = 8;

export const buildingName = b => b?.building_metadata?.name || '';

export function normalize(raw) {
  return String(raw || '').trim().toLowerCase().replace(/[-_/,]+/g, ' ').replace(/\s+/g, ' ');
}

function parseFloor(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (FLOOR_ALIASES[t] !== undefined) return FLOOR_ALIASES[t];
    const m = t.match(/^(?:fl(?:oor)?)(\d+)$/);
    if (m) return parseInt(m[1], 10);
    if ((t === 'floor' || t === 'fl') && /^\d+$/.test(tokens[i + 1] || '')) return parseInt(tokens[i + 1], 10);
  }
  return null;
}

export function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

function scoreBuilding(q, tokens, b) {
  const code = b.building.toLowerCase(), name = buildingName(b).toLowerCase();
  if (code === q || name === q) return 100;
  if (tokens.includes(code)) return 92;
  if (code.startsWith(q)) return 90;
  if (name && name.startsWith(q)) return 85;
  if (name && name.includes(q)) return 75;
  if (code.includes(q)) return 70;
  if (tokens.some(t => t.length >= 3 && ((name && name.includes(t)) || code.includes(t)))) return 65;
  return 0;
}

function roomMatches(room, q, floor, codes, names) {
  const code = room.building.toLowerCase(), num = String(room.room).toLowerCase();
  const name = (names.get(room.building) || '').toLowerCase();
  if (`${code} ${num}`.includes(q) || `${code}${num}`.includes(q.replace(/ /g, '')) || num.includes(q) || (name && name.includes(q))) {
    if (floor !== null && codes.length && (!codes.includes(room.building) || room.floor !== floor)) return false;
    return true;
  }
  if (floor !== null && room.floor === floor) return !codes.length || codes.includes(room.building);
  return false;
}

function scoreRoom(room, q, tokens) {
  const num = String(room.room).toLowerCase(), last = tokens[tokens.length - 1] || q;
  let s = 0;
  if (num === last || num === q) s += 50;
  else if (num.startsWith(last)) s += 30;
  else if (num.includes(last)) s += 15;
  if (room.empty !== false) s += 10;
  if (room.minutes_until_next === null) s += 5;
  return s;
}

function codesFromTokens(tokens, buildings) {
  const codes = [];
  for (const t of tokens) {
    if (!t || STOPWORDS.has(t) || FLOOR_ALIASES[t] !== undefined) continue;
    for (const b of buildings) {
      const code = b.building.toLowerCase(), name = buildingName(b).toLowerCase();
      if ((code === t || code.startsWith(t) || (t.length >= 3 && name.includes(t))) && !codes.includes(b.building)) codes.push(b.building);
    }
  }
  return codes;
}

const bestFree = (rooms, n) => rooms.filter(r => r.empty !== false).sort(byMostFree).slice(0, n);

function nearby(q, buildings, rooms) {
  const out = [], seen = new Set();
  for (const b of buildings) {
    const code = b.building.toLowerCase(), name = buildingName(b).toLowerCase();
    const dCode = editDistance(q, code);
    const dName = q.length >= 3 && name ? editDistance(q, name.slice(0, Math.max(q.length, 4))) : 9;
    if ((dCode > 0 && dCode <= 2) || (dName > 0 && dName <= 2)) out.push({ kind: 'building', data: b });
    if (out.length >= 3) return out;
  }
  const digits = q.replace(/\D/g, '');
  const add = r => {
    const key = `${r.building}|${r.room}`;
    if (seen.has(key) || out.length >= 3) return;
    seen.add(key);
    out.push({ kind: 'room', data: r });
  };
  if (digits.length >= 2) {
    for (const r of rooms) {
      const num = String(r.room), nd = num.replace(/\D/g, '');
      if (num.includes(digits) || (nd.length >= 2 && editDistance(digits, nd) <= 1)) add(r);
    }
  }
  for (const r of bestFree(rooms, 3)) add(r);
  return out.slice(0, 3);
}

/** Returns {query, empty, buildings, rooms, nearby, findRoom}. */
export function searchModel(raw, buildings = [], rooms = []) {
  const q = normalize(raw);
  if (!q) {
    return { query: '', empty: true, nearby: [], findRoom: true,
      buildings: [...buildings].sort((a, b) => freeCount(b) - freeCount(a)).slice(0, 3),
      rooms: bestFree(rooms, 3) };
  }
  const tokens = q.split(' ').filter(Boolean);
  const floor = parseFloor(tokens);
  const codes = codesFromTokens(tokens, buildings);
  const names = new Map(buildings.map(b => [b.building, buildingName(b)]));
  const matchedBuildings = buildings.map(b => ({ b, score: scoreBuilding(q, tokens, b) }))
    .filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, MAX_BUILDINGS).map(x => x.b);
  const matchedRooms = rooms.filter(r => roomMatches(r, q, floor, codes, names))
    .sort((a, b) => scoreRoom(b, q, tokens) - scoreRoom(a, q, tokens)).slice(0, MAX_ROOMS);
  const hits = matchedBuildings.length + matchedRooms.length > 0;
  return { query: String(raw).trim(), empty: false, buildings: matchedBuildings, rooms: matchedRooms,
    nearby: hits ? [] : nearby(q, buildings, rooms), findRoom: !hits };
}

/** Floor used only to group the building panel. A recorded floor wins. */
export function panelFloor(room) {
  if (Number.isInteger(room.floor)) return room.floor;
  const id = String(room.room).toUpperCase();
  if (id.startsWith('G') || id.startsWith('B')) return 0;
  const digit = id.match(/\d/);
  return digit ? Number(digit[0]) : 1;
}
