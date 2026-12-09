"""static/engine.js must answer exactly like the Flask availability APIs.

The browser computes rooms, buildings, room detail and heatmaps locally from
/api/schedule-data. Every case here is answered twice: once by the real Flask
view and once by engine.js under Node, and the JSON plus the effective query
context (or the 4xx problem) must be identical.
"""
import json
import random
import shutil
import subprocess
from datetime import date, time
from pathlib import Path
from unittest.mock import patch

import pytest

from app import create_app
from tests.test_availability_facts import entry

ROOT = Path(__file__).resolve().parents[1]
RUNNER = r"""
const Engine = require(process.argv[1]);
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const index = Engine.build(input.data);
const out = input.cases.map(({path, query, clock}) => {
  try {
    const result = Engine.answer(index, path, new URLSearchParams(query), clock);
    return {status: 200, data: result.data, context: result.context};
  } catch (error) {
    if (!error.status) throw error;
    return {status: error.status, data: error.problem};
  }
});
process.stdout.write(JSON.stringify(out));
"""
PATHS = ['/api/rooms', '/api/rooms/all', '/api/buildings', '/api/room/schedule', '/api/heatmap']


def run_engine(data, cases):
    node = shutil.which('node')
    assert node, 'Node is required; engine parity must not silently skip'
    result = subprocess.run(
        [node, '-e', RUNNER, str(ROOT / 'static' / 'engine.js')],
        input=json.dumps({'data': data, 'cases': cases}), capture_output=True, text=True, check=True,
    )
    return json.loads(result.stdout)


def flask_answer(client, path, query, clock):
    weekday, now_min = clock['weekday'], clock['nowMin']
    with patch('app.get_current_time', return_value=(weekday, time(now_min // 60, now_min % 60))):
        response = client.get(path, query_string=query)
    context = None
    if response.status_code == 200 and 'X-Query-Day' in response.headers:
        context = {
            'day': response.headers['X-Query-Day'], 'at': response.headers['X-Query-Time'],
            'timezone': response.headers['X-Query-Timezone'],
            'preview': response.headers['X-Query-Preview'] == '1',
        }
    if response.status_code != 200:
        return {'status': response.status_code, 'data': response.get_json()}
    return {'status': 200, 'data': response.get_json(), 'context': context}


def assert_parity(client, cases):
    data = client.get('/api/schedule-data').get_json()
    engine = run_engine(data, cases)
    for case, local in zip(cases, engine):
        server = flask_answer(client, case['path'], case['query'], case['clock'])
        assert local == server, case


def random_cases(rooms, buildings, count, seed):
    rng = random.Random(seed)
    cases = []
    for _ in range(count):
        path = rng.choice(PATHS)
        query = {}
        if rng.random() < 0.5:
            query['day'] = rng.choice(['Monday', 'tuesday', '3', '6', 'Funday', ''])
        if rng.random() < 0.6:
            query['at'] = rng.choice(['00:00', '07:59', '09:00', '13:15', '23:59', f'{rng.randrange(24):02d}:{rng.randrange(60):02d}', '25:00', 'x'])
        if rng.random() < 0.3:
            query['until'] = rng.choice(['10:00', '14:00', '23:59', '9:00', '24:00', f'{rng.randrange(24):02d}:{rng.randrange(60):02d}'])
        elif rng.random() < 0.4:
            query['for'] = rng.choice(['0', '30', '90', '600', '-5', 'abc', '1439'])
        if path in ('/api/room/schedule',):
            building, room = rng.choice(rooms + [('NOPE', '1')])
            query.update(building=building, room=room)
            if rng.random() < 0.15:
                query['_weekday'] = rng.choice(['0', '4', '7', 'x', '+2'])
        elif path in ('/api/rooms', '/api/rooms/all', '/api/heatmap') and rng.random() < 0.6:
            query['building'] = rng.choice(buildings + ['NOPE'])
        clock = {'weekday': rng.randrange(7), 'nowMin': rng.choice([0, 420, 545, 600, 779, 780, 1020, 1439, rng.randrange(1440)])}
        cases.append({'path': path, 'query': query, 'clock': clock})
    return cases


def test_engine_matches_flask_on_edge_case_schedule(tmp_path):
    entries = [
        entry('14:30', '16:00', capacity=30),
        entry('09:00', '10:00', days=(1,), capacity=50),
        entry('12:00', '14:00', room='315', capacity=40),
        entry('13:00', '15:00', room='315', capacity=None),       # overlapping
        entry('15:00', '16:00', room='315', days=(0, 2)),          # touching
        entry('12:00', '14:00', room='315', course='CS 101'),      # duplicate slot, new course
        entry('09:00', '10:00', building='TIER', room='G-08', days=(1,), capacity=None),
        entry('00:00', '23:59', building='TIER', room='ALL', days=(5,)),
        entry('07:00', '08:00', building='FMH', room='101', days=(0, 1, 2, 3, 4, 5, 6)),
    ]
    app = create_app(entries, visit_db_path=str(tmp_path / 'visits.sqlite3'))
    client = app.test_client()
    rooms = sorted({(e['building'], e['room']) for e in entries})
    buildings = sorted({e['building'] for e in entries})
    assert_parity(client, random_cases(rooms, buildings, 400, seed=7))


def test_engine_matches_flask_on_bundled_schedule(tmp_path):
    app = create_app(visit_db_path=str(tmp_path / 'visits.sqlite3'))
    client = app.test_client()
    data = client.get('/api/schedule-data').get_json()
    if not data['rooms']:
        pytest.fail('bundled schedule did not load')
    rooms = [(r[0], r[1]) for r in data['rooms']]
    buildings = data['building_codes']
    assert_parity(client, random_cases(rooms, buildings, 250, seed=11))


def test_schedule_data_is_content_addressed_and_revalidates(tmp_path):
    app = create_app([entry('09:00', '10:00')], visit_db_path=str(tmp_path / 'visits.sqlite3'))
    client = app.test_client()
    first = client.get('/api/schedule-data')
    assert first.status_code == 200
    assert first.headers['Cache-Control'] == 'no-cache'
    assert first.get_json()['version'] == first.headers['X-Schedule-Version']
    again = client.get('/api/schedule-data', headers={'If-None-Match': first.headers['ETag']})
    assert again.status_code == 304 and again.data == b''


def test_schedule_data_etag_tracks_row_order_the_version_ignores(tmp_path):
    """Equal-start classes keep export order in room detail, so a reordered
    upload must change the compact body and its ETag even though the
    order-insensitive schedule version stays the same."""
    a = entry('09:00', '10:00', course='A')
    b = entry('09:00', '10:30', course='B')
    first = create_app([a, b], visit_db_path=str(tmp_path / 'one.sqlite3')).test_client()
    second = create_app([b, a], visit_db_path=str(tmp_path / 'two.sqlite3')).test_client()
    one, two = first.get('/api/schedule-data'), second.get('/api/schedule-data')
    assert one.headers['X-Schedule-Version'] == two.headers['X-Schedule-Version']
    assert one.headers['ETag'] != two.headers['ETag']
    assert second.get('/api/schedule-data', headers={'If-None-Match': one.headers['ETag']}).status_code == 200
    for client in (first, second):
        assert_parity(client, [{'path': '/api/room/schedule', 'query': {'building': 'KUPF', 'room': '207', 'day': 'Monday', 'at': '08:00'},
                                'clock': {'weekday': 0, 'nowMin': 480}}])


def test_engine_matches_flask_on_python_parsing_edge_cases(tmp_path):
    app = create_app([entry('09:00', '10:00'), entry('13:00', '14:00', days=(2,))],
                     visit_db_path=str(tmp_path / 'visits.sqlite3'))
    clock = {'weekday': 2, 'nowMin': 780}
    queries = [
        {'day': 'constructor'}, {'day': '__proto__'}, {'day': 'toString'}, {'day': '２'}, {'day': ' 03 '},
        {'at': '09:00', 'for': '1_000'}, {'for': '1_0'}, {'for': '１２０'}, {'for': ' +30 '}, {'for': '3__0'},
        {'at': '０９:３０'}, {'at': '9:5'}, {'at': ' 13:00 '}, {'at': '24:00'}, {'at': '٠٩:٠٠'},
        {'until': '１４:００'}, {'at': '09:00', 'until': '09:00'}, {'until': '14:00 '},
        # Python str.strip() whitespace, not JavaScript trim(): U+FEFF is kept, U+0085/U+001C stripped.
        {'day': '\ufeff2'}, {'day': '\x852\x1c'}, {'at': '\u300013:00\x85'}, {'for': '\x1f60'}, {'for': '\ufeff60'}, {'for': '\x1c5'}, {'for': '\x855'}, {'day': '\x1c2'},
    ]
    cases = [{'path': path, 'query': q, 'clock': clock} for q in queries
             for path in ('/api/rooms/all', '/api/buildings')]
    for weekday in ('２', '+2', '+-2', '2_0', 'monday', '٣', '0', '6', '7'):
        for extra in ({}, {'until': 'bad'}):
            cases.append({'path': '/api/room/schedule', 'clock': clock,
                          'query': {'building': 'KUPF', 'room': '207', '_weekday': weekday, **extra}})
    assert_parity(app.test_client(), cases)


def test_schedule_data_embeds_the_schedule_info_payload(tmp_path):
    app = create_app([entry('09:00', '10:00'), entry('11:00', '12:00', room='315', days=(3,))],
                     visit_db_path=str(tmp_path / 'visits.sqlite3'))
    client = app.test_client()
    for day in (date(2026, 10, 5), date(2026, 10, 8), date(2026, 10, 11)):   # Monday, Thursday, Sunday
        with patch('app.eastern_day', return_value=(day.weekday(), day)):
            data = client.get('/api/schedule-data').get_json()
            info = client.get('/api/schedule-info').get_json()
        assert data['info'] == info


def test_unchanged_schedule_data_is_served_from_the_body_cache(tmp_path):
    app = create_app([entry('09:00', '10:00')], visit_db_path=str(tmp_path / 'visits.sqlite3'))
    client = app.test_client()
    monday = date(2026, 10, 5)
    with patch('app.eastern_day', return_value=(monday.weekday(), monday)):  # no midnight between requests
        first = client.get('/api/schedule-data')
        with patch('app.json.dumps', side_effect=AssertionError('schedule-data body rebuilt')):
            again = client.get('/api/schedule-data', headers={'If-None-Match': first.headers['ETag']})
    assert again.status_code == 304


def test_schedule_data_weekday_and_date_come_from_one_clock_read(tmp_path):
    """Straddling midnight must not pair Sunday's weekday with Monday's date."""
    from datetime import datetime as real_datetime
    from app import EASTERN
    reads = iter([real_datetime(2026, 10, 11, 23, 59, 59, 999999, tzinfo=EASTERN),   # Sunday
                  real_datetime(2026, 10, 12, 0, 0, 0, tzinfo=EASTERN)])             # Monday
    class Clock(real_datetime):
        @classmethod
        def now(cls, tz=None):
            return next(reads)
    with patch('app.datetime', Clock):
        weekday, today = __import__('app').eastern_day()
    assert (weekday, today) == (6, date(2026, 10, 11))
