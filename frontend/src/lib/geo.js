// Walking distance and location quality. Calibrated against the real campus:
// NJIT's buildings span about 465 m with a median gap of 177 m between them.

export const CAMPUS_CENTER = [40.7424, -74.1779];

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000, rad = d => d * Math.PI / 180;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Whether a fix at this accuracy can honestly rank buildings. */
export function locationQuality(accuracyMeters) {
  const a = Number(accuracyMeters);
  if (accuracyMeters === null || !Number.isFinite(a) || a <= 0) {
    return { tier: 'unusable', message: "Your device didn't say how accurate its location is, so rooms aren't sorted by distance." };
  }
  if (a <= 50) return { tier: 'good', message: '' };
  if (a <= 150) return { tier: 'coarse', message: `Location is only accurate to about ${Math.round(a)} m, so nearby buildings may be out of order.` };
  return { tier: 'unusable', message: `Location is only accurate to about ${Math.round(a)} m, which is too rough to sort by distance.` };
}

// A two-minute-old fix can be ~160 m wrong at walking pace: enough to invert the ranking.
export const POSITION_MAX_AGE_MS = 120000;

export function isPositionStale(pos, nowMs) {
  if (!pos || !Number.isFinite(pos.at)) return true;
  return nowMs - pos.at > POSITION_MAX_AGE_MS;
}

// Haversine is straight-line; campus paths make a walk about 40% longer.
// The metres stay a measured straight line; only the time is corrected.
export const WALKING_PATH_TIME_FACTOR = 1.4;
export const WALKING_METERS_PER_SECOND = 1.35;

export function formatDistance(meters) {
  if (meters === null || meters === undefined) return '';
  if (meters < 50) return 'Under 50 m away';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km away`;
  const mins = Math.max(1, Math.ceil(meters / WALKING_METERS_PER_SECOND / 60 * WALKING_PATH_TIME_FACTOR));
  return `${Math.round(meters)} m, ${mins} min walk`;
}

/** Coordinates come from the server's building_metadata, never a client table. */
export function buildingPoint(meta) {
  const c = meta?.coordinates;
  return c && Number.isFinite(c.lat) && Number.isFinite(c.lng) ? [c.lat, c.lng] : null;
}

export function distanceTo(pos, point) {
  if (!pos || !point) return null;
  return haversineMeters(pos.lat, pos.lon, point[0], point[1]);
}

export function usablePosition(pos, nowMs) {
  return !!pos && !isPositionStale(pos, nowMs) && locationQuality(pos.accuracy).tier !== 'unusable';
}

export function requestLocation(geolocation = globalThis.navigator?.geolocation, now = () => Date.now()) {
  return new Promise((resolve, reject) => {
    if (!geolocation) return reject(Object.assign(new Error('unsupported'), { code: 0 }));
    geolocation.getCurrentPosition(
      pos => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy, at: now() }),
      reject,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 },
    );
  });
}
