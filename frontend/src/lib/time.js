// Formatting for campus (Eastern) times. Inputs are minutes after midnight or
// "HH:MM" strings exactly as the API and the URL carry them.

export function toMinutes(hhmm) {
  if (typeof hhmm !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
}

/** "3:15" — the short form used in status copy ("Free until 3:15"). */
export function clock(min) {
  if (!Number.isFinite(min)) return '';
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}`;
}

/** "3:15 PM" — used where the time stands alone. */
export function clockFull(min) {
  if (!Number.isFinite(min)) return '';
  const h = Math.floor(min / 60) % 24;
  return `${clock(min)} ${h >= 12 ? 'PM' : 'AM'}`;
}

export function clockFromHHMM(hhmm) {
  const m = toMinutes(hhmm);
  return m === null ? '' : clockFull(m);
}

/** "45 min", "2 h", "1 h 30 min". */
export function duration(mins) {
  if (!Number.isFinite(mins) || mins < 0) return '';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Receipt time in Eastern: "1:00 PM", or "Oct 5, 1:00 PM" when not today. */
export function stamp(iso, now = Date.now()) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const day = d => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).format(d);
  const time = date.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  if (day(date) === day(new Date(now))) return time;
  return `${date.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' })}, ${time}`;
}

export const SHORT_DAYS = { Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri', Saturday: 'Sat', Sunday: 'Sun' };
