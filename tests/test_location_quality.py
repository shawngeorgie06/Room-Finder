"""Distance ranking honesty, executed from frontend/src/lib/geo.js.

Calibrated against the campus: buildings span about 465 m with a median gap of
177 m, so a fix must be good enough to separate neighbouring buildings.
"""
from tests.frontend_node import run_node


def tiers(accuracies):
    return run_node(f"return {accuracies!r}.map(a => geo.locationQuality(a).tier);".replace('None', 'null'), {'geo': 'geo.js'})


def test_good_accuracy_ranks_normally():
    assert tiers([5, 25, 50]) == ['good'] * 3


def test_coarse_accuracy_still_ranks_but_is_flagged():
    assert tiers([51, 90, 150]) == ['coarse'] * 3


def test_unusable_accuracy_refuses_to_rank():
    assert tiers([151, 300, 1000]) == ['unusable'] * 3


def test_missing_or_nonsensical_accuracy_is_treated_as_unusable():
    """A device claiming 0 m is reporting nonsense, not perfection."""
    assert tiers([None, 0, -1]) == ['unusable'] * 3


def test_tiers_carry_a_human_message_except_when_good():
    good, coarse, unusable = run_node('return [5, 90, 400].map(a => geo.locationQuality(a));', {'geo': 'geo.js'})
    assert good['message'] == ''
    assert '90' in coarse['message']
    assert coarse['message'] and unusable['message']


def test_position_staleness():
    now = 1_000_000
    result = run_node(f"""
        const now = {now};
        return [[now, now], [now - 30000, now], [now - 120001, now], [now - 600000, now]].map(([at, t]) => geo.isPositionStale({{ at }}, t))
          .concat([geo.isPositionStale(null, now), geo.isPositionStale({{}}, now)]);
    """, {'geo': 'geo.js'})
    assert result == [False, False, True, True, True, True]


def test_distance_labels_allow_for_campus_walking_paths():
    """Metres are straight-line; only the walking time carries the path factor, rounded up."""
    assert run_node('return [40, 100, 180, 800, 1000, null].map(d => geo.formatDistance(d));', {'geo': 'geo.js'}) == [
        'Under 50 m away', '100 m, 2 min walk', '180 m, 4 min walk', '800 m, 14 min walk', '1.0 km away', '',
    ]


def test_building_points_come_from_server_metadata_only():
    result = run_node("""
        return [geo.buildingPoint({ coordinates: { lat: 40.74, lng: -74.17 } }), geo.buildingPoint({ coordinates: null }), geo.buildingPoint(undefined)];
    """, {'geo': 'geo.js'})
    assert result == [[40.74, -74.17], None, None]
