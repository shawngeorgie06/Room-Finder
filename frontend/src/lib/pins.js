// Saved rooms. The storage format ("BUILDING|ROOM" strings under pinnedRooms)
// predates this app and is kept so existing pins survive.
export const PIN_KEY = 'pinnedRooms';

export const pinKey = (building, room) => `${building}|${room}`;

export function readPins(storage) {
  try {
    // Inside the try: the localStorage getter itself throws when storage is blocked.
    storage ??= globalThis.localStorage;
    const pins = JSON.parse(storage.getItem(PIN_KEY) || '[]');
    return Array.isArray(pins) ? pins.filter(pin => typeof pin === 'string' && pin.includes('|')) : [];
  } catch { return []; }
}

export function writePins(pins, storage) {
  try { storage ??= globalThis.localStorage; storage.setItem(PIN_KEY, JSON.stringify(pins)); } catch { /* private mode: pins last for this tab */ }
}

export function togglePin(pins, building, room) {
  const key = pinKey(building, room);
  return pins.includes(key) ? pins.filter(p => p !== key) : [...pins, key];
}

export function splitPin(pin) {
  const i = pin.indexOf('|');
  return { building: pin.slice(0, i), room: pin.slice(i + 1) };
}

/**
 * Saved rooms ignore the building and duration filters and keep occupied or
 * vanished pins. Without a loaded roster nothing is known; with one, a pin
 * that is not in it is reported missing.
 */
export function savedRooms(pins, roster) {
  return pins.map(pin => {
    const { building, room } = splitPin(pin);
    if (!Array.isArray(roster)) return { building, room, availabilityUnknown: true };
    return roster.find(r => r.building === building && String(r.room) === room) || { building, room, missingFromSchedule: true };
  });
}
