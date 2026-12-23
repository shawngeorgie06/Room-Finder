// The one definition of a room's status and its wording. Colour is always
// paired with these words; nothing else in the app decides free/soon/busy.
import { clock, duration } from './time.js';

export const DEFAULT_SOON = 30;

/** The single closing-soon comparison. undefined minutes are unknown, not soon. */
export function isClosingSoon(room, threshold = DEFAULT_SOON) {
  const mins = room.minutes_until_next;
  return mins !== null && mins !== undefined && mins <= threshold;
}

/**
 * kind: free | soon | busy | unknown
 * text: the sentence for a list row or the detail header ("Free until 3:15")
 * short: a tile-sized form ("Until 3:15", "In use")
 * detail: a secondary fact (remaining time), empty when there is none
 */
export function roomStatus(room, threshold = DEFAULT_SOON) {
  if (!room || room.availabilityUnknown) {
    return { kind: 'unknown', text: 'Availability unknown', short: 'Unknown', detail: '' };
  }
  if (room.missingFromSchedule) {
    return { kind: 'unknown', text: 'Not in this schedule', short: 'Not listed', detail: '' };
  }
  if (room.empty === false) {
    // The busy room is free again at available_from_min; never quote free minutes.
    const from = room.available_from_min;
    return { kind: 'busy', text: Number.isFinite(from) ? `In use until ${clock(from)}` : 'In use',
      short: 'In use', detail: '' };
  }
  const mins = room.minutes_until_next;
  if (mins === undefined) return { kind: 'free', text: 'Free now', short: 'Free', detail: '' };
  if (mins === null) return { kind: 'free', text: 'Free rest of day', short: 'Rest of day', detail: '' };
  const until = Number.isFinite(room.available_until_min) ? room.available_until_min : null;
  const text = until === null ? `Free for ${duration(mins)}` : `Free until ${clock(until)}`;
  return {
    kind: isClosingSoon(room, threshold) ? 'soon' : 'free',
    text,
    short: until === null ? duration(mins) : `Until ${clock(until)}`,
    detail: duration(mins),
  };
}

/** Words for whether the room fits the requested window, for screen readers and the Saved list. */
export function windowFit(room) {
  if (room.availabilityUnknown || room.missingFromSchedule) return '';
  if (room.matches_requested_window === false) return 'Not free for your whole window';
  if (room.matches_requested_window === true) return '';
  return '';
}

/** Ranking used by the finder and suggestions: free all day first, then most minutes. */
export function byMostFree(a, b) {
  const ma = a.minutes_until_next, mb = b.minutes_until_next;
  if (ma === null && mb === null) return 0;
  if (ma === null) return -1;
  if (mb === null) return 1;
  return (mb ?? -1) - (ma ?? -1);
}

/**
 * A building's free rooms for the query on screen: with a window or duration,
 * only rooms free for all of it (`matching_rooms`, as /api/rooms lists them);
 * otherwise rooms free at that moment (the two are equal then).
 */
export const freeCount = b => b?.matching_rooms ?? b?.empty_rooms ?? 0;

/**
 * The per-room twin of freeCount(): free for all of the window or duration
 * when one is set (matches_requested_window), otherwise free at that moment.
 */
export const fitsQuery = r => !!r && !r.availabilityUnknown && !r.missingFromSchedule
  && (typeof r.matches_requested_window === 'boolean' ? r.matches_requested_window : r.empty !== false);

/** No more classes that day: what "only rooms free for the rest of the day" keeps. */
export const freeRestOfDay = r => r.minutes_until_next === null;

/** Occupancy band for a building marker or row: words, never colour alone. */
export function buildingBand(b) {
  if (!b || !b.total_rooms) return { kind: 'unknown', text: 'No rooms' };
  const free = freeCount(b);
  if (free === 0) return { kind: 'busy', text: 'Full' };
  const share = free / b.total_rooms;
  return share >= 0.5 ? { kind: 'free', text: `${free} free` } : { kind: 'soon', text: `${free} free` };
}
