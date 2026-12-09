/* Browser availability engine.
 *
 * A faithful port of the server's availability model (schedule.py and the
 * /api/* views in app.py) over the compact /api/schedule-data snapshot.
 * With the snapshot loaded, every availability answer is computed locally:
 * no request per filter change, room tap or building panel.
 *
 * Parity with the Flask responses is enforced by tests/test_engine_parity.py,
 * which runs this file under Node against the real endpoints.
 * Shared by the browser (window.RoomFinderEngine) and Node (module.exports).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoomFinderEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const DAY_INDEX = Object.fromEntries(DAY_NAMES.map((d, i) => [d.toLowerCase(), i]));
  const AVAILABILITY_PATHS = new Set(['/api/rooms', '/api/rooms/all', '/api/buildings', '/api/room/schedule']);
  const HEATMAP_HOURS = Array.from({ length: 15 }, (_, i) => i + 7);

  /** A 4xx answer shaped like the Flask JSON error, for the caller to map. */
  function problem(status, body) {
    return Object.assign(new Error(body.error || `HTTP ${status}`), { status, problem: body });
  }

  function build(data) {
    if (!data || data.format !== 1 || !Array.isArray(data.rooms) || !Array.isArray(data.strings)) {
      throw new Error('Unsupported schedule data format');
    }
    const strings = data.strings;
    const metaByCode = new Map(data.building_codes.map((code, i) => [code, data.buildings[i]]));
    const rooms = data.rooms.map(([building, room, capacity, meta, raw]) => ({
      building, room, capacity, meta,
      // Original export order is kept: detail sorting must be stable like Python's.
      classes: raw.map(([mask, start, end, course, title, instructor]) => ({
        mask, start, end, course: strings[course], title: strings[title], instructor: strings[instructor],
      })),
    }));
    const byKey = new Map(rooms.map(r => [`${r.building}\u0000${r.room}`, r]));
    const byBuilding = new Map();
    for (const r of rooms) {
      if (!byBuilding.has(r.building)) byBuilding.set(r.building, []);
      byBuilding.get(r.building).push(r);
    }
    return { version: data.version, rooms, byKey, byBuilding, metaByCode };
  }

  // ── schedule.py ────────────────────────────────────────────────────────────
  function mergedBusyIntervals(classes) {
    const intervals = classes.map(c => [c.start, c.end]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged = [];
    for (const [start, end] of intervals) {
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }

  function availabilityFacts(intervals, nowMin, requestedEndMin) {
    let empty = true, availableFrom = nowMin, availableUntil = null;
    for (const [start, end] of intervals) {
      if (end <= nowMin) continue;
      if (start <= nowMin) { empty = false; availableFrom = end; }
      else { availableUntil = start; break; }
    }
    return {
      empty,
      matches_requested_window: empty && (availableUntil === null || requestedEndMin <= availableUntil),
      available_from_min: availableFrom,
      available_until_min: availableUntil,
      minutes_until_next: empty && availableUntil !== null ? availableUntil - nowMin : null,
    };
  }

  const onDay = (room, weekday) => room.classes.filter(c => c.mask & (1 << weekday));

  function roomRow(room, ctx) {
    return {
      building: room.building, room: room.room, capacity: room.capacity,
      ...availabilityFacts(mergedBusyIntervals(onDay(room, ctx.weekday)), ctx.nowMin, ctx.endMin),
      ...room.meta,
    };
  }

  // ── app.py query parsing (resolve_query_context / prepare_availability_context) ──
  // Python's int() and strptime accept any Unicode decimal digit (category Nd),
  // e.g. fullwidth "２". Nd digits come in contiguous 0–9 runs, so a digit's
  // value is its distance from the start of its run, modulo 10.
  const ND = /^\p{Nd}$/u;
  function digitValue(ch) {
    let cp = ch.codePointAt(0);
    while (ND.test(String.fromCodePoint(cp - 1))) cp -= 1;
    return (ch.codePointAt(0) - cp) % 10;
  }
  // str.strip(): Python's whitespace set (str.isspace), which differs from
  // String.prototype.trim — e.g. U+FEFF is not whitespace, U+001C–U+001F and U+0085 are.
  const PY_SPACE = '[\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]';
  const PY_STRIP = new RegExp(`^${PY_SPACE}+|${PY_SPACE}+$`, 'g');
  const pyStrip = text => text.replace(PY_STRIP, '');
  // int() strips a narrower set than str.strip(): not U+001C–U+001F.
  const INT_SPACE = '[\\t\\n\\v\\f\\r\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]';
  const INT_STRIP = new RegExp(`^${INT_SPACE}+|${INT_SPACE}+$`, 'g');
  const asciiDigits = text => Array.from(text, ch => (ND.test(ch) ? String(digitValue(ch)) : ch)).join('');
  /** Python int(text): surrounding whitespace, a sign, Nd digits with single underscores between. */
  function pyInt(text) {
    const s = String(text).replace(INT_STRIP, '');
    if (!/^[+-]?\p{Nd}+(?:_\p{Nd}+)*$/u.test(s)) return null;
    return Number(asciiDigits(s).replace(/_/g, ''));
  }
  function parseDay(text) {
    if (!text) return null;
    const s = pyStrip(text).toLowerCase();
    // Own-property lookup only: "constructor" is not a weekday.
    if (Object.prototype.hasOwnProperty.call(DAY_INDEX, s)) return DAY_INDEX[s];
    const d = pyInt(s);
    return d !== null && d >= 0 && d <= 6 ? d : null;
  }
  function parseAt(text) {
    // datetime.strptime(text.strip(), '%H:%M') with Python's Unicode \d.
    const m = text ? /^(2[0-3]|[01]\p{Nd}|\p{Nd}):([0-5]\p{Nd}|\p{Nd})$/u.exec(pyStrip(text)) : null;
    if (!m) return null;
    const h = Number(asciiDigits(m[1])), min = Number(asciiDigits(m[2]));
    return h < 24 && min < 60 ? h * 60 + min : null;
  }
  function parseFor(text) {
    // request.args.get('for', default=0, type=int), floored at zero.
    if (text === null) return 0;
    return Math.max(0, pyInt(text) || 0);
  }
  // str.isdigit() also admits superscripts etc., but _weekday is only valid when
  // int() parses it too, which needs Nd digits only — so Nd is exact here.
  const pyIsDigit = s => /^\p{Nd}+$/u.test(s);
  const minuteLabel = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

  /** Returns the query context, or throws the same 400 problem the server sends. */
  function queryContext(path, params, clock) {
    let weekday = clock.weekday, nowMin = clock.nowMin;
    const atMin = parseAt(params.get('at'));
    if (atMin !== null) nowMin = atMin;
    const day = parseDay(params.get('day'));
    if (day !== null) weekday = day;
    const forMins = parseFor(params.get('for'));
    let preview = atMin !== null || day !== null;
    if (path === '/api/room/schedule' && params.has('_weekday')) {
      const raw = params.get('_weekday'), override = parseDay(raw);
      // app.py: raw.strip().lstrip('+-').isdigit() and parse_day_param(raw) is not None.
      if (!pyIsDigit(pyStrip(raw).replace(/^[+-]+/, '')) || override === null) {
        throw problem(400, { error: '_weekday must be an integer from 0 to 6', error_code: 'invalid_weekday' });
      }
      weekday = override;
      preview = true;
    }
    const untilText = params.get('until');
    const untilMin = parseAt(untilText);
    if (untilText !== null && (!/^[0-9]{2}:[0-9]{2}$/.test(untilText) || untilMin === null)) {
      throw problem(400, { error: 'Window end must be a valid HH:MM time', error_code: 'invalid_window' });
    }
    let endMin;
    if (untilMin !== null) {
      if (untilMin <= nowMin) {
        throw problem(400, atMin === null
          ? { error: 'Window end must be after its start on the same day', error_code: 'window_ended' }
          : { error: 'Window end must be after its start on the same day', error_code: 'invalid_window' });
      }
      endMin = untilMin;
    } else {
      endMin = nowMin + forMins;
      if (endMin > 24 * 60) {
        throw problem(400, atMin === null
          ? { error: 'Choose a shorter duration or a start time; this search cannot cross midnight.', error_code: 'duration_exceeds_day' }
          : { error: 'Duration must not cross midnight', error_code: 'invalid_window' });
      }
    }
    return {
      weekday, nowMin, endMin,
      context: { day: DAY_NAMES[weekday], at: minuteLabel(nowMin), timezone: 'America/New_York', preview },
    };
  }

  // Python's round(): halves go to the even neighbour.
  function roundHalfEven(x) {
    const floor = Math.floor(x), diff = x - floor;
    if (diff > 0.5) return floor + 1;
    if (diff < 0.5) return floor;
    return floor % 2 === 0 ? floor : floor + 1;
  }
  const clockLabel = m => { const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

  function roomsFor(index, building) {
    return building ? index.byBuilding.get(building) || [] : index.rooms;
  }

  function roomSchedule(index, params, ctx) {
    const building = pyStrip(params.get('building') || ''), roomId = pyStrip(params.get('room') || '');
    if (!building || !roomId) throw problem(400, { error: 'building and room are required' });
    const room = index.byKey.get(`${building}\u0000${roomId}`);
    if (!room) throw problem(404, { error: 'Room not found in the active schedule' });
    const availability = roomRow(room, ctx);
    const nowMin = ctx.nowMin;
    const classes = onDay(room, ctx.weekday).slice().sort((a, b) => a.start - b.start).map(c => ({
      time_start: clockLabel(c.start), time_end: clockLabel(c.end),
      start_min: c.start, end_min: c.end, is_current: c.start <= nowMin && nowMin < c.end,
      course: c.course, title: c.title, instructor: c.instructor,
    }));
    const next = availabilityFacts(mergedBusyIntervals(classes.map(c => ({ start: c.start_min, end: c.end_min }))), nowMin, nowMin);
    return {
      ...availability, classes, now_min: nowMin, occupied_now: !availability.empty,
      next_class: classes.find(c => c.start_min > nowMin) || null,
      weekday: DAY_NAMES[ctx.weekday],
      next_free_window: next.available_until_min === null ? null : {
        start: clockLabel(next.available_from_min), end: clockLabel(next.available_until_min),
        duration_mins: next.available_until_min - next.available_from_min,
      },
    };
  }

  function heatmap(index, params) {
    const building = pyStrip(params.get('building') || '');
    if (!building) throw problem(400, { error: 'building is required' });
    const rooms = index.byBuilding.get(building);
    if (!rooms) throw problem(404, { error: `No rooms found for building ${building}.` });
    const days = [];
    for (let d = 0; d < 7; d++) {
      days.push(HEATMAP_HOURS.map(h => rooms.filter(r =>
        r.classes.some(c => (c.mask & (1 << d)) && c.start < (h + 1) * 60 && c.end > h * 60)).length));
    }
    return { building, total_rooms: rooms.length, hours: HEATMAP_HOURS.slice(), days };
  }

  /**
   * Answer one GET the way the Flask app would.
   * clock = {weekday: 0–6 (Monday=0), nowMin} in campus (Eastern) time.
   * Returns {data, context}; context is null for non-availability paths.
   * Throws an Error with {status, problem} for the server's 4xx answers.
   */
  function answer(index, path, params, clock) {
    if (path === '/api/heatmap') return { data: heatmap(index, params), context: null };
    if (!AVAILABILITY_PATHS.has(path)) throw new Error(`Engine cannot answer ${path}`);
    const ctx = queryContext(path, params, clock);
    let data;
    if (path === '/api/room/schedule') data = roomSchedule(index, params, ctx);
    else if (path === '/api/buildings') {
      const counts = new Map();
      for (const room of index.rooms) {
        const row = roomRow(room, ctx);
        if (!counts.has(room.building)) counts.set(room.building, { building: room.building, total_rooms: 0, empty_rooms: 0, matching_rooms: 0 });
        const c = counts.get(room.building);
        c.total_rooms += 1; c.empty_rooms += row.empty ? 1 : 0; c.matching_rooms += row.matches_requested_window ? 1 : 0;
      }
      data = [...counts.keys()].sort().map(code => {
        const c = counts.get(code), occupied = c.total_rooms - c.empty_rooms;
        return { ...c, occupied_rooms: occupied, occupancy_pct: roundHalfEven(occupied / c.total_rooms * 100),
          building_metadata: structuredCloneSafe(index.metaByCode.get(code)) };
      });
    } else {
      const rows = roomsFor(index, params.get('building') || '').map(room => roomRow(room, ctx));
      data = path === '/api/rooms' ? rows.filter(r => r.matches_requested_window) : rows;
    }
    return { data, context: ctx.context };
  }

  function structuredCloneSafe(value) {
    return value === undefined ? null : JSON.parse(JSON.stringify(value));
  }

  return { build, answer, DAY_NAMES };
});
