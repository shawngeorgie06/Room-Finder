"""The frontend's query/transport boundary and app-state contracts, executed.

static/reliability.js is run as shipped. The app's own modules
(frontend/src/lib) are imported as ES modules under Node; rendering is
covered by the Playwright suite in tests/browser.
"""
import os
import re
import json
import subprocess
from pathlib import Path

from tests.frontend_node import ROOT as REPO, run_node


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def run_reliability(script):
    """Execute the shipping query/transport helpers, not a copy of their logic."""
    module = Path(ROOT) / 'static' / 'reliability.js'
    result = subprocess.run(
        ['node', '-e', f'const R = require({json.dumps(str(module))});\n'
         + '(async () => {\n' + script + '\n})().catch(e => {console.error(e); process.exit(1)});'],
        capture_output=True, text=True, timeout=20)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_canonical_query_roundtrips_legacy_days_and_explicit_end():
    result = run_reliability("""
        const q = R.readQuery(new URLSearchParams('day=0&at=13:00&for=120&until=14:00&building=CKB'));
        console.log(JSON.stringify([q, R.queryParams(q, true).toString(),
            R.validateQuery(q, '13:00'), R.validateQuery({...q, until:'13:00'}, '13:00'),
            R.validateQuery({...q, until:'12:00'}, '13:00')]));
    """)
    assert result[0] == dict(day='Monday', at='13:00', **{'for': 120}, until='14:00', building='CKB')
    assert 'until=14%3A00' in result[1] and 'for=120' in result[1]
    assert result[2] == ''
    assert 'after' in result[3] and 'after' in result[4]


def test_query_validation_and_eastern_context_do_not_use_browser_timezone():
    result = run_reliability("""
        const invalid = ['24:00', 'banana'].map(at => R.validateQuery({day:'Monday', at, for:0, until:'', building:''}, '13:00'));
        const time = R.campusTime(new Date('2026-10-06T01:15:00Z'));
        console.log(JSON.stringify({invalid, time, label: R.contextLabel({day:'Monday', at:'13:00', for:0, until:'15:00', building:''})}));
    """)
    assert all(result['invalid'])
    assert result['time'] == {'day': 'Monday', 'at': '21:15'}
    assert result['label'] == 'Preview · Monday · 1:00 PM ET – 3:00 PM ET'


def test_replayed_context_is_never_labelled_now():
    """An offline replay answers for its retrieval time, not the present."""
    result = run_reliability("""
        const query = {day:'', at:'', for:0, until:'', building:''};
        const live = {day:'Monday', at:'13:00', timezone:'America/New_York', preview:false};
        console.log(JSON.stringify([
            R.contextLabel(query, live, false),
            R.contextLabel(query, live, true),
            R.contextLabel({...query, day:'Monday'}, {...live, preview:true}, true),
        ]));
    """)
    assert result[0] == 'Now · Monday · 1:00 PM ET'
    assert result[1] == 'Last known · Monday · 1:00 PM ET'
    assert result[2] == 'Preview · Monday · 1:00 PM ET'


def test_fetch_preserves_original_offline_timestamp_and_empty_success():
    result = run_reliability("""
        const packet = await R.request('/api/rooms', {fetchImpl: async () => new Response('[]', {headers: {
            'X-Room-Finder-Cache':'offline', 'X-Room-Finder-Fetched-At':'2026-10-05T16:00:00Z',
            'X-Schedule-Version':'v1', 'X-Query-Day':'Monday', 'X-Query-Time':'13:00',
            'X-Query-Timezone':'America/New_York', 'X-Query-Preview':'1'}})});
        const unknown = await R.request('/api/rooms', {fetchImpl: async () => new Response('[]', {headers: {'X-Room-Finder-Cache':'offline'}})});
        console.log(JSON.stringify({data:packet.data, stamp:packet.fetchedAt, cache:packet.cache, unknown:unknown.fetchedAt}));
    """)
    assert result == {'data': [], 'stamp': '2026-10-05T16:00:00.000Z', 'cache': 'offline', 'unknown': None}


def test_fetch_bounds_body_read_and_rejects_http_failures():
    result = run_reliability("""
        const errors = [];
        for (const fetchImpl of [async () => new Response('{}', {status:503}),
            async () => ({ok:true, headers:new Headers(), json:() => new Promise(() => {})})]) {
            try { await R.request('/api/rooms', {fetchImpl, timeoutMs:10}); }
            catch(e) { errors.push(e.kind); }
        }
        console.log(JSON.stringify(errors));
    """)
    assert result == ['error', 'timeout']


def test_auth_configuration_recovery_is_not_shown_for_public_schedule_outage():
    result = run_reliability("""
        const messages = [];
        for (const url of ['/api/rooms', '/api/export-schedule', '/api/upload-schedule']) {
            try { await R.request(url, {fetchImpl:async () => new Response('{}', {status:503})}); }
            catch(e) { messages.push(e.message); }
        }
        console.log(JSON.stringify(messages));
    """)
    assert 'password' not in result[0].lower()
    assert all('configured upload password' in message for message in result[1:])


def test_transport_preserves_bounded_literal_validation_and_attachment_name():
    result = run_reliability("""
        const messages = [];
        for (const status of [400,404,413,422]) {
            try { await R.request('/api/upload-schedule',{fetchImpl:async()=>new Response(JSON.stringify({error:'<b>Fix the file</b>'+ 'x'.repeat(800)}),{status})}); }
            catch(e) {messages.push({kind:e.kind,message:e.message});}
        }
        const file = await R.request('/api/export-schedule?term=202690',{responseType:'blob',fetchImpl:async()=>new Response('bytes',{headers:{'Content-Disposition':'attachment; filename=Course_Schedule_202690.xlsx'}})});
        console.log(JSON.stringify({messages,filename:file.filename}));
    """)
    assert all(message['kind'] == 'validation' for message in result['messages'])
    assert all(message['message'].startswith('<b>Fix the file</b>') and len(message['message']) <= 600 for message in result['messages'])
    assert result['filename'] == 'Course_Schedule_202690.xlsx'


def test_snapshot_rejects_mixed_version_or_query_and_never_renews_replay():
    result = run_reliability("""
        const p = {version:'v1', context:{day:'Monday',at:'13:00',timezone:'America/New_York',preview:true},
            fetchedAt:'2026-10-05T16:00:00.000Z', cache:'offline'};
        const errors = [];
        for (const other of [{...p,version:'v2'}, {...p,context:{...p.context,at:'13:01'}}, {...p,version:null}]) {
            try { R.snapshotMetadata([p,other]); } catch(e) {errors.push(e.kind);}
        }
        console.log(JSON.stringify({errors, meta:R.snapshotMetadata([p,{...p,fetchedAt:'2026-10-05T17:00:00.000Z',cache:'network'}])}));
    """)
    assert result['errors'] == ['inconsistent'] * 3
    assert result['meta']['fetchedAt'] == '2026-10-05T16:00:00.000Z'
    assert result['meta']['offline'] is True


def test_window_ended_is_distinct_from_retryable_http_error():
    result = run_reliability("""
        try { await R.request('/api/rooms?until=12:00', {fetchImpl:async () => new Response(JSON.stringify({error_code:'window_ended'}), {status:400})}); }
        catch(e) { console.log(JSON.stringify({kind:e.kind,message:e.message})); }
    """)
    assert result['kind'] == 'window-ended'
    assert 'ended' in result['message']


def test_impossible_duration_and_invalid_preview_are_terminal_validation_errors():
    result = run_reliability("""
        const errors = [];
        for (const error_code of ['duration_exceeds_day', 'invalid_window']) {
            try { await R.request('/api/rooms?for=120', {fetchImpl:async () => new Response(JSON.stringify({error_code}), {status:400})}); }
            catch(e) { errors.push({kind:e.kind,message:e.message}); }
        }
        console.log(JSON.stringify(errors));
    """)
    assert all(error['kind'] == 'invalid' for error in result)
    assert 'shorter duration' in result[0]['message']
    assert 'start time' in result[1]['message']


def test_latest_generation_guards_commit_even_when_abort_is_ignored():
    result = run_reliability("""
        const gate = R.createGeneration();
        const first = gate.begin('Monday');
        const second = gate.begin('Tuesday');
        const commits = [];
        gate.commit(second, () => commits.push('new'));
        gate.commit(first, () => commits.push('old'));
        console.log(JSON.stringify({commits, aborted:first.signal.aborted}));
    """)
    assert result == {'commits': ['new'], 'aborted': True}



STORE_HARNESS = """
const calls = [];
const now = Date.parse('2026-10-05T17:00:00.000Z');
const answer = (url, data) => ({ data, cache: 'network', fetchedAt: new Date(now).toISOString(), serverTime: now, receivedAt: now,
  version: 'v1', filename: '', context: url.startsWith('/api/schedule-info') ? null :
    { day: 'Monday', at: '13:00', timezone: 'America/New_York', preview: true } });
const request = async url => {
  calls.push(url);
  if (url.startsWith('/api/schedule-info')) return answer(url, { schedule_version: 'v1' });
  if (url.startsWith('/api/room/schedule')) return answer(url, { classes: [], occupied_now: false });
  if (url.startsWith('/api/heatmap')) return answer(url, { days: [], hours: [], total_rooms: 0 });
  return answer(url, ROSTER);
};
const engine = { index: () => null, version: () => null, want() {} };
"""


def test_unloaded_saved_roster_is_unknown_not_proven_absent():
    result = run_node("""
        return pins.savedRooms(['CKB|217'], undefined).map(room => ({ room, status: status.roomStatus(room).text }));
    """, {'pins': 'pins.js', 'status': 'status.js'})
    assert result[0]['status'] == 'Availability unknown'
    assert not result[0]['room'].get('missingFromSchedule')


def test_empty_roster_is_success_not_fallback_to_stale_free_rooms():
    result = run_node(STORE_HARNESS.replace('ROSTER', '[]') + """
        const s = store.createStore({ request, engine, now: () => now, query: { day: '', at: '', for: 0, until: '', building: '' } });
        await s.setTarget({});
        return { phase: s.state.phase, roster: store.visible(s.state).roster, saved: pins.savedRooms(['OLD|101'], store.visible(s.state).roster) };
    """, {'store': 'store.js', 'pins': 'pins.js'})
    assert result['phase'] == 'empty'
    assert result['roster'] == []
    assert result['saved'] == [{'building': 'OLD', 'room': '101', 'missingFromSchedule': True}]


def test_all_availability_query_paths_include_explicit_end():
    result = run_node(STORE_HARNESS.replace('ROSTER', '[]') + """
        const s = store.createStore({ request, engine, now: () => now,
          query: { day: 'Monday', at: '13:00', for: 30, until: '15:00', building: 'CKB' } });
        await s.setTarget({ room: { building: 'CKB', room: '217' }, building: 'CKB' });
        return calls;
    """, {'store': 'store.js'})
    availability = [url for url in result if url.split('?')[0] in ('/api/rooms', '/api/rooms/all', '/api/buildings', '/api/room/schedule')]
    assert len(availability) == 4
    for url in availability:
        assert 'until=15%3A00' in url and 'at=13%3A00' in url and 'day=Monday' in url and 'for=30' in url
    assert any(url.startswith('/api/rooms?') and 'building=CKB' in url for url in result)


def test_detail_uses_additive_availability_without_claiming_busy_room_free():
    result = run_node("""
        return [
          status.roomStatus({ empty: true, minutes_until_next: 50, available_until_min: 830 }, 60),
          status.roomStatus({ empty: false, available_from_min: 1250, available_until_min: null, minutes_until_next: null }, 60),
          status.roomStatus({ empty: false, minutes_until_next: null }, 60),
        ];
    """, {'status': 'status.js'})
    assert result[0]['kind'] == 'soon' and result[0]['text'] == 'Free until 1:50'
    assert result[1] == {'kind': 'busy', 'text': 'In use until 8:50', 'short': 'In use', 'detail': ''}
    assert result[2]['text'] == 'In use' and 'free' not in result[2]['text'].lower()


def test_exact_room_identity_does_not_change_legacy_first_dash_parsing():
    result = run_node("""
        return [urls.parseRoomParam('A-B-C-1', 'A-B'), urls.parseRoomParam('A-B-C-1', null),
          urls.roomParams({ building: 'A-B', room: 'C-1' }), urls.roomParams({ building: 'A', room: 'B-C-1' }),
          urls.roomParams({ building: 'CKB', room: 'G-08' })];
    """, {'urls': 'urlstate.js'})
    assert result[0] == {'building': 'A-B', 'room': 'C-1'}
    assert result[1] == {'building': 'A', 'room': 'B-C-1'}
    assert result[2] == {'room': 'A-B-C-1', 'roomBuilding': 'A-B'}
    assert result[3] == {'room': 'A-B-C-1'}
    assert result[4] == {'room': 'CKB-G-08'}


def test_all_shareable_view_values_are_still_handled():
    """Shared links are an advertised feature; every view and the old aliases must parse.
    Map and Buildings merged into the Campus tab ('dashboard'), so both open it."""
    result = run_node("""
        return ['dashboard', 'rooms', 'map', 'settings', 'buildings', 'nonsense'].map(view => urls.readURL(`?view=${view}`).view);
    """, {'urls': 'urlstate.js'})
    assert result == ['dashboard', 'rooms', 'dashboard', 'settings', 'dashboard', 'dashboard']


def test_url_state_roundtrips_every_parameter():
    result = run_node("""
        const search = '?day=Monday&at=13%3A00&for=90&until=15%3A00&building=CKB&view=rooms&freeAllDay=1&saved=1&soon=45&room=A-B-C-1&roomBuilding=A-B';
        const state = urls.readURL(search);
        return { state, written: urls.writeURL(state), negative: urls.readURL('?for=-5').query.for, fraction: urls.readURL('?for=1.5').query.for };
    """, {'urls': 'urlstate.js'})
    assert result['state']['query'] == {'day': 'Monday', 'at': '13:00', 'for': 90, 'until': '15:00', 'building': 'CKB'}
    assert result['state']['saved'] is True and result['state']['freeAllDay'] is True and result['state']['soon'] == 45
    params = dict(p.split('=') for p in result['written'][1:].split('&'))
    assert params == {'day': 'Monday', 'at': '13%3A00', 'for': '90', 'until': '15%3A00', 'building': 'CKB', 'view': 'rooms',
                      'freeAllDay': '1', 'saved': '1', 'soon': '45', 'room': 'A-B-C-1', 'roomBuilding': 'A-B'}
    # The server floors `for` at 0 and ignores non-integers; the client never rejects those.
    assert result['negative'] == 0 and result['fraction'] == 0


def test_saved_rooms_ignore_hidden_filters_and_keep_occupied_and_missing_pins():
    """Saved is a Rooms scope: it reads the whole roster, not the free-rooms feed."""
    pins_result = run_node("""
        const roster = [{ building: 'CKB', room: 'G-08', empty: false, matches_requested_window: false }];
        return pins.savedRooms(pins.readPins({ getItem: () => '["CKB|G-08","OLD|100A",7,"bad"]' }), roster);
    """, {'pins': 'pins.js'})
    assert pins_result == [dict(building='CKB', room='G-08', empty=False, matches_requested_window=False),
                           dict(building='OLD', room='100A', missingFromSchedule=True)]


def test_index_serves_the_built_entry_from_the_manifest():
    import app as app_module
    manifest = json.loads((Path(REPO) / 'static' / 'app' / 'manifest.json').read_text())
    entry = manifest['src/main.js']
    html = app_module.create_app(schedule=[]).test_client().get('/').data.decode()
    assert f'<script type="module" src="/static/app/{entry["file"]}"></script>' in html
    for css in entry['css']:
        assert f'href="/static/app/{css}"' in html
    for file in [entry['file'], *entry['css']]:
        assert (Path(REPO) / 'static' / 'app' / file).is_file()
