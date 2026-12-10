"""Room status wording and kinds, executed from frontend/src/lib/status.js.

One module decides free / closing soon / in use / unknown and the words shown
with each colour. These pin the boundaries (the soon threshold on both sides,
zero, explicit null and missing minutes) and the promises the copy must not
make, such as free minutes on an occupied room.
"""
import re
from pathlib import Path

from tests.frontend_node import ROOT, run_node

CASES = [
    {'empty': False, 'minutes_until_next': 10, 'available_from_min': 840},
    {'empty': False, 'minutes_until_next': None},
    {'empty': True, 'minutes_until_next': None},
    {'empty': True, 'minutes_until_next': 0, 'available_until_min': 780},
    {'empty': True, 'minutes_until_next': 29, 'available_until_min': 809},
    {'empty': True, 'minutes_until_next': 30, 'available_until_min': 810},
    {'empty': True, 'minutes_until_next': 31, 'available_until_min': 811},
    {'empty': True, 'minutes_until_next': 60, 'available_until_min': 840},
    {'empty': True, 'minutes_until_next': 95, 'available_until_min': 875},
    {'minutes_until_next': 5},
]


def statuses(threshold=30, field=None):
    out = run_node(f"return {CASES!r}.map(room => status.roomStatus(room, {threshold}));".replace('None', 'null')
                   .replace('False', 'false').replace('True', 'true'), {'status': 'status.js'})
    return [s[field] for s in out] if field else out


def test_room_status_kinds():
    assert statuses(field='kind') == ['busy', 'busy', 'free', 'soon', 'soon', 'soon', 'free', 'free', 'free', 'soon']


def test_room_status_text_is_plain_and_never_promises_minutes_on_a_busy_room():
    assert statuses(field='text') == [
        'In use until 2:00', 'In use', 'Free rest of day', 'Free until 1:00', 'Free until 1:29', 'Free until 1:30',
        'Free until 1:31', 'Free until 2:00', 'Free until 2:35', 'Free for 5 min',
    ]


def test_short_text_fits_a_tile():
    assert statuses(field='short') == [
        'In use', 'In use', 'Rest of day', 'Until 1:00', 'Until 1:29', 'Until 1:30', 'Until 1:31', 'Until 2:00', 'Until 2:35', '5 min',
    ]
    assert all(len(text) <= 11 for text in statuses(field='short'))


def test_remaining_time_is_a_separate_fact_and_absent_when_busy():
    assert statuses(field='detail') == ['', '', '', '0 min', '29 min', '30 min', '31 min', '1 h', '1 h 35 min', '5 min']


def test_unknown_statuses_have_tile_sized_short_text():
    unknown, missing, nothing = run_node(
        "return [status.roomStatus({availabilityUnknown: true}), status.roomStatus({missingFromSchedule: true}), status.roomStatus(null)];",
        {'status': 'status.js'})
    assert (unknown['short'], missing['short']) == ('Unknown', 'Not listed')
    assert unknown['text'] == 'Availability unknown' and unknown['kind'] == 'unknown'
    assert missing['text'] == 'Not in this schedule' and missing['kind'] == 'unknown'
    assert nothing['kind'] == 'unknown'


def test_threshold_moves_the_soon_boundary():
    """At a 60-minute threshold the 31- and 60-minute rooms are closing soon, 95 is not."""
    assert statuses(threshold=60, field='kind') == ['busy', 'busy', 'free', 'soon', 'soon', 'soon', 'soon', 'soon', 'free', 'soon']


def test_missing_minutes_do_not_claim_no_more_classes():
    """Absent timing facts are unknown, unlike the explicit null API fact."""
    result = run_node("return status.roomStatus({ empty: true });", {'status': 'status.js'})
    assert result['kind'] == 'free' and result['text'] == 'Free now'


def test_the_soon_comparison_is_written_exactly_once():
    sources = [p.read_text() for p in (ROOT / 'frontend' / 'src').rglob('*') if p.suffix in ('.js', '.svelte')]
    occurrences = sum(len(re.findall(r'<=\s*threshold', text)) for text in sources)
    assert occurrences == 1, 'the closing-soon comparison belongs only in isClosingSoon()'


def test_status_colour_lives_in_css_tokens_with_light_and_dark_values():
    css = (ROOT / 'frontend' / 'src' / 'app.css').read_text()
    light, dark = css.split('@media (prefers-color-scheme: dark)', 1)
    for token in ('--free', '--soon', '--busy', '--free-dot', '--soon-dot', '--busy-dot', '--accent'):
        assert f'{token}:' in light and f'{token}:' in dark, token
    for component in (ROOT / 'frontend' / 'src' / 'components').glob('*.svelte'):
        assert not re.search(r'#[0-9a-fA-F]{6}\b', component.read_text()), f'{component.name} hardcodes a colour'
